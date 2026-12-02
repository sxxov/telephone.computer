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
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"golang.org/x/sync/errgroup"

	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
)

// rowBytes is a row's size: four rows fill a 4 KiB page, so a file is about its rows' size.
const rowBytes = 1000

// Run is one drill's data: Tenants tenant files, of which the first Deleted belong to deleted users.
type Run struct {
	Name             string
	Tenants, Deleted int
}

// FormatUser returns tenant i's user id, a version 4 UUID from the run's name and i.
func (r Run) FormatUser(i int) string {
	sum := sha256.Sum256(fmt.Appendf(nil, "%s/%d", r.Name, i))
	sum[6] = sum[6]&0x0f | 0x40
	sum[8] = sum[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", sum[0:4], sum[4:6], sum[6:8], sum[8:10], sum[10:16])
}

// makeRows returns tenant i's rows. Nine tenants in ten hold 4 to 32 KiB, nearly one in ten 128 to 512 KiB, and one in
// a hundred 2 MiB: about 65 KiB on average.
func (r Run) makeRows(i int) [][]byte {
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

// hashRows returns the SHA-256 of rows in order.
func hashRows(rows [][]byte) [sha256.Size]byte {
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
	tenants := filepath.Join(dir, store.TenantFiles)
	if err := os.Mkdir(tenants, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return Seeded{}, err
	}
	var (
		bytes atomic.Int64
		g     errgroup.Group
	)
	g.SetLimit(workers)
	for i := range r.Tenants {
		g.Go(func() error {
			n, err := writeTenant(ctx, store.FormatTenantFilePath(dir, r.FormatUser(i)), r.makeRows(i))
			bytes.Add(n)
			return err
		})
	}
	if err := g.Wait(); err != nil {
		return Seeded{}, err
	}
	control, err := store.OpenControl(ctx, filepath.Join(dir, store.ControlFile))
	if err != nil {
		return Seeded{}, err
	}
	err = control.Write(ctx, func(tx *sql.Tx) (err error) {
		for i := range r.Deleted {
			err = errors.Join(err, controldb.New(tx).LogDeletion(ctx, controldb.LogDeletionParams{
				UserID: r.FormatUser(i), DeletedAt: time.Now().UnixMilli(),
			}))
		}
		return err
	})
	if err := errors.Join(err, control.Close()); err != nil {
		return Seeded{}, err
	}
	return Seeded{Tenants: r.Tenants, Deleted: r.Deleted, Bytes: bytes.Load(), Took: time.Since(start)}, nil
}

// writeTenant creates the tenant file at path, as the server opens it, with rows, returning their bytes.
func writeTenant(ctx context.Context, path string, rows [][]byte) (int64, error) {
	db, err := store.OpenTenant(ctx, path)
	if err != nil {
		return 0, err
	}
	var n int64
	err = db.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "CREATE TABLE drill_rows (id INTEGER PRIMARY KEY, body BLOB NOT NULL) STRICT")
		for _, row := range rows {
			if err != nil {
				break
			}
			_, err = tx.ExecContext(ctx, "INSERT INTO drill_rows (body) VALUES (?)", row)
			n += int64(len(row))
		}
		return err
	})
	if err != nil {
		return 0, errors.Join(err, db.Close())
	}
	return n, db.Close()
}

// What the drill (tools/cmd/drill) and its agent on a Fly machine (tools/cmd/drill/agent) share: the defaults of their
// flags, the agent's answers, one JSON object per command, and how both wait.
const (
	// Prefix starts every drill's run name, which is its bucket prefix: the agent acts on no other.
	Prefix = "drill-"
	// Tenants is how many tenant files a run seeds unless told otherwise, and Deleted how many of them belong to
	// deleted users.
	Tenants, Deleted = 5000, 50
	// ProbeAddr is where the agent's probe server listens on the restored machine.
	ProbeAddr = ":8081"
)

// Memory is the server's resident memory now and at its peak, from /proc/<pid>/status.
type Memory struct {
	RSS, Peak string
}

// Volume is what the agent sees of the machine: the /proc/mounts line of the server's data directory, whose options
// say whether modification times are written lazily, and the kernel's release.
type Volume struct {
	Mount, Kernel string
}

// Process is how the server runs (server/harden), as the kernel lists it in /proc/<pid>/status and limits: its uids,
// gids and supplementary groups, no_new_privs, its effective and permitted capabilities (hexadecimal masks), and its
// core file limit; whether it is undumpable, which the kernel shows by making /proc/<pid>'s files root's while the
// process runs as another user; then of the entries in its data directory, how many there are, and how many another
// user owns or may read.
type Process struct {
	UID, GID, Groups, NoNewPrivs, CapEff, CapPrm, CoreLimit string
	Undumpable                                              bool
	Entries, Exposed                                        int
}

func (p Process) String() string {
	return fmt.Sprintf("uid %s, gid %s, groups [%s], no_new_privs %s, capabilities %s effective, %s permitted, "+
		"core file limit %s, undumpable %t; %d of %d data entries exposed",
		p.UID, p.GID, p.Groups, p.NoNewPrivs, p.CapEff, p.CapPrm, p.CoreLimit, p.Undumpable, p.Exposed, p.Entries)
}

// CheckHardened fails unless the server runs as server/harden makes it: no uid, gid or group of root's, no capability
// effective or permitted, a core file limit of 0, soft and hard, and undumpable. It names each that is not.
func (p Process) CheckHardened() error {
	var problems []error
	if !IsRootless(p.UID) {
		problems = append(problems, fmt.Errorf("uids %q: root's, or none read", p.UID))
	}
	if !IsRootless(p.GID) {
		problems = append(problems, fmt.Errorf("gids %q: root's, or none read", p.GID))
	}
	if slices.Contains(strings.Fields(p.Groups), "0") {
		problems = append(problems, fmt.Errorf("groups %q: root's", p.Groups))
	}
	if !isMaskEmpty(p.CapEff) || !isMaskEmpty(p.CapPrm) {
		problems = append(problems, fmt.Errorf("capabilities %q effective and %q permitted, want none", p.CapEff,
			p.CapPrm))
	}
	if limit := strings.Fields(p.CoreLimit); len(limit) < 2 || limit[0] != "0" || limit[1] != "0" {
		problems = append(problems, fmt.Errorf("core file limit %q, want 0", p.CoreLimit))
	}
	if !p.Undumpable {
		problems = append(problems, errors.New("dumpable: /proc/<pid>'s files are not root's, want undumpable"))
	}
	return errors.Join(problems...)
}

// IsRootless is whether ids, an id list as /proc/<pid>/status writes it, was read and holds no id of root's.
func IsRootless(ids string) bool {
	fields := strings.Fields(ids)
	return len(fields) > 0 && !slices.Contains(fields, "0")
}

// isMaskEmpty is whether a capability mask, as /proc/<pid>/status writes it in hexadecimal, holds no capability.
func isMaskEmpty(mask string) bool {
	n, err := strconv.ParseUint(mask, 16, 64)
	return err == nil && n == 0
}

// CheckUnexposed fails unless no entry of the data directory is another user's or readable by one.
func (p Process) CheckUnexposed() error {
	if p.Exposed != 0 || p.Entries == 0 {
		return fmt.Errorf("%d of %d data entries exposed, want 0 of some", p.Exposed, p.Entries)
	}
	return nil
}

// Waited is the agent's wait answer: the server's last /healthz, how long the wait took, the server's memory and
// process then, its monitor's process, and the machine's volume.
type Waited struct {
	Healthz string
	Took    time.Duration
	Memory  Memory
	Process Process
	Monitor Process
	Volume  Volume
}

// Purged is the agent's purge answer: the prefix, how many copies it removed, and how many the bucket lists under it
// after.
type Purged struct {
	Prefix       string
	Copies, Left int
}

// Deployment is the agent's deployment answer: whether the bucket keeps old versions, as S3 names it, which must be
// empty; and the names of the variables the server's environment sets that are neither config's, a tuning variable's
// nor Fly's own, which the drill prints.
type Deployment struct {
	Versioning string
	Others     []string
}

// Provoked is the agent's provoke answer: what the step did, a phrase each.
type Provoked struct {
	Did []string
}

// Poll calls done every interval, the first time at once, until it reports true, fails, or ctx ends.
func Poll(ctx context.Context, interval time.Duration, done func() (bool, error)) error {
	for {
		ok, err := done()
		if ok || err != nil {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(interval):
		}
	}
}
