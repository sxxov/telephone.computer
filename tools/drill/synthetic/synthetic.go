// Package synthetic makes the restore drill's data: tenant files of random bytes and a deletion log, each derived
// from the drill's run name and a tenant's number alone, so the drill verifies a restore without a manifest. Nothing
// in them is content: a row is bytes from a seeded generator.
package synthetic

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"sync"
	"time"

	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/migrate"
)

// rowBytes is a row's size: four rows fill a 4 KiB page, so a file is about its rows' size.
const rowBytes = 1000

// Run is one drill's data: Tenants tenant files, of which the first Deleted belong to deleted users.
type Run struct {
	Name             string
	Tenants, Deleted int
}

// User is tenant i's user id, a version 4 UUID from the run's name and i.
func (r Run) User(i int) string {
	sum := sha256.Sum256(fmt.Appendf(nil, "%s/%d", r.Name, i))
	sum[6] = sum[6]&0x0f | 0x40
	sum[8] = sum[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", sum[0:4], sum[4:6], sum[6:8], sum[8:10], sum[10:16])
}

// rows returns tenant i's rows. Nine tenants in ten hold 4 to 32 KiB, nearly one in ten 128 to 512 KiB, and one in a
// hundred 2 MiB: about 65 KiB on average.
func (r Run) rows(i int) [][]byte {
	stream := rand.NewChaCha8(sha256.Sum256(fmt.Appendf(nil, "%s/rows/%d", r.Name, i)))
	gen := rand.New(stream)
	var size int
	switch p := gen.IntN(100); {
	case p < 90:
		size = 4<<10 + gen.IntN(28<<10)
	case p < 99:
		size = 128<<10 + gen.IntN(384<<10)
	default:
		size = 2 << 20
	}
	rows := make([][]byte, 0, size/rowBytes+1)
	for left := size; left > 0; left -= rowBytes {
		row := make([]byte, min(rowBytes, left))
		_, _ = stream.Read(row) // ChaCha8's Read never fails
		rows = append(rows, row)
	}
	return rows
}

// digest is the SHA-256 of rows in order.
func digest(rows [][]byte) [sha256.Size]byte {
	h := sha256.New()
	for _, row := range rows {
		h.Write(row)
	}
	return [sha256.Size]byte(h.Sum(nil))
}

// Seeded is what Seed wrote.
type Seeded struct {
	Tenants, Deleted int
	Bytes            int64
	Took             time.Duration
}

// Seed writes the run's tenant files into the data directory dir as the server keeps them (WAL, migrated), each with
// its rows in a drill_rows table, then logs the deletion of the first r.Deleted users in control.db. It may run beside
// the server, which picks the files up at its next pass. workers files are written at once.
func (r Run) Seed(ctx context.Context, dir string, workers int) (Seeded, error) {
	start := time.Now()
	tenants := filepath.Join(dir, store.TenantsName)
	if err := os.Mkdir(tenants, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return Seeded{}, err
	}
	var bytes int64
	var mu sync.Mutex
	err := Each(r.Tenants, workers, func(i int) error {
		rows := r.rows(i)
		n, err := writeTenant(ctx, filepath.Join(tenants, store.TenantName(r.User(i))), rows)
		mu.Lock()
		bytes += n
		mu.Unlock()
		return err
	})
	if err != nil {
		return Seeded{}, err
	}
	control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlName))
	if err != nil {
		return Seeded{}, err
	}
	for i := range r.Deleted {
		err = errors.Join(err, controldb.New(control).LogDeletion(ctx, controldb.LogDeletionParams{
			UserID: r.User(i), DeletedAt: time.Now().UnixMilli(),
		}))
	}
	if err := errors.Join(err, control.Close()); err != nil {
		return Seeded{}, err
	}
	return Seeded{Tenants: r.Tenants, Deleted: r.Deleted, Bytes: bytes, Took: time.Since(start)}, nil
}

// writeTenant creates the tenant file at path, migrated, with rows, returning their bytes.
func writeTenant(ctx context.Context, path string, rows [][]byte) (int64, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"+
		"&_pragma=synchronous(FULL)&_txlock=immediate")
	if err != nil {
		return 0, err
	}
	db.SetMaxOpenConns(1)
	var n int64
	_, err = migrate.Up(ctx, db, tenant.Migrations)
	if err == nil {
		n, err = insert(ctx, db, rows)
	}
	return n, errors.Join(err, db.Close())
}

func insert(ctx context.Context, db *sql.DB, rows [][]byte) (int64, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	_, err = tx.ExecContext(ctx, "CREATE TABLE drill_rows (id INTEGER PRIMARY KEY, body BLOB NOT NULL) STRICT")
	var n int64
	for _, row := range rows {
		if err != nil {
			break
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO drill_rows (body) VALUES (?)", row)
		n += int64(len(row))
	}
	if err != nil {
		return 0, errors.Join(err, tx.Rollback())
	}
	return n, tx.Commit()
}

// Each runs fn for 0 to n-1, workers at a time, and joins their errors.
func Each(n, workers int, fn func(i int) error) error {
	var (
		wg   sync.WaitGroup
		mu   sync.Mutex
		errs []error
	)
	next := make(chan int)
	for range min(workers, n) {
		wg.Go(func() {
			for i := range next {
				if err := fn(i); err != nil {
					mu.Lock()
					errs = append(errs, err)
					mu.Unlock()
				}
			}
		})
	}
	for i := range n {
		next <- i
	}
	close(next)
	wg.Wait()
	return errors.Join(errs...)
}
