package synthetic

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"golang.org/x/sync/errgroup"

	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
)

// shown bounds the problems Verified keeps: the first few say what broke.
const shown = 20

// VerifyAnswer is what Verify found, and the agent's verify answer.
type VerifyAnswer struct {
	// Kept counts the tenant files that hold exactly their rows, and Erased the deleted users with neither a file
	// nor a copy in the bucket.
	Kept, Erased int
	// Problems counts what is wrong, and Shown describes the first of them.
	Problems int
	Shown    []string
	// Memory is the server's memory once the agent verified, which Verify leaves empty.
	Memory Memory
}

func (v *VerifyAnswer) formatProblem(format string, args ...any) {
	v.Problems++
	if len(v.Shown) < shown {
		v.Shown = append(v.Shown, fmt.Sprintf(format, args...))
	}
}

// Verify checks the data directory dir and the bucket's keys against the run after a restore: every kept user's
// tenant file holds exactly its rows; no deleted user has a tenant file or a copy; control.db still logs every
// deletion. workers files are read at once.
func (r Run) Verify(ctx context.Context, dir string, keys []string, workers int) (VerifyAnswer, error) {
	var (
		v  VerifyAnswer
		mu sync.Mutex
		g  errgroup.Group
	)
	g.SetLimit(workers)
	for i := range r.Tenants {
		g.Go(func() error {
			problem := r.checkTenant(ctx, dir, keys, i)
			mu.Lock()
			defer mu.Unlock()
			switch {
			case problem != "":
				v.formatProblem("%s", problem)
			case i < r.Deleted:
				v.Erased++
			default:
				v.Kept++
			}
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		return v, err
	}
	control, err := sql.Open("sqlite", "file:"+filepath.Join(dir, store.ControlFile)+"?mode=ro")
	if err != nil {
		return v, err
	}
	logged, err := controldb.New(control).ListDeletedUsers(ctx)
	if err := errors.Join(err, control.Close()); err != nil {
		return v, err
	}
	for i := range r.Deleted {
		if !slices.Contains(logged, r.FormatUser(i)) {
			v.formatProblem("control.db does not log the deletion of %s", r.FormatUser(i))
		}
	}
	return v, nil
}

// checkTenant describes what is wrong with tenant i: a deleted user's file or copy that survived, or a kept user's file
// that is missing or holds other rows. It is empty when nothing is.
func (r Run) checkTenant(ctx context.Context, dir string, keys []string, i int) string {
	user := r.FormatUser(i)
	path := store.FormatTenantFilePath(dir, user)
	_, err := os.Stat(path)
	if i < r.Deleted {
		switch {
		case !errors.Is(err, fs.ErrNotExist):
			return fmt.Sprintf("deleted user %s has a tenant file (%v)", user, err)
		case slices.Contains(keys, replica.FormatTenantKey(user)):
			return fmt.Sprintf("deleted user %s has a copy in the bucket", user)
		}
		return ""
	}
	if err != nil {
		return fmt.Sprintf("user %s has no tenant file: %v", user, err)
	}
	got, err := readRowsDigest(ctx, path)
	switch {
	case err != nil:
		return fmt.Sprintf("user %s's tenant file: %v", user, err)
	case got != hashRows(r.makeRows(i)):
		return fmt.Sprintf("user %s's tenant file holds other rows", user)
	}
	return ""
}

// readRowsDigest returns the digest of the drill_rows in the tenant file at path, in order.
func readRowsDigest(ctx context.Context, path string) ([sha256.Size]byte, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		return [sha256.Size]byte{}, err
	}
	rows, err := db.QueryContext(ctx, "SELECT body FROM drill_rows ORDER BY id")
	if err != nil {
		return [sha256.Size]byte{}, errors.Join(err, db.Close())
	}
	var bodies [][]byte
	for rows.Next() {
		var body []byte
		if err := rows.Scan(&body); err != nil {
			return [sha256.Size]byte{}, errors.Join(err, rows.Close(), db.Close())
		}
		bodies = append(bodies, body)
	}
	return hashRows(bodies), errors.Join(rows.Err(), rows.Close(), db.Close())
}
