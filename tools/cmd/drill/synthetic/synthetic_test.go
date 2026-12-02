package synthetic_test

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"testing"
	"time"

	"telephone.computer/server/config"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/shared/logging"
	"telephone.computer/tools/cmd/drill/synthetic"
)

var run = synthetic.Run{Name: "drill-test", Tenants: 30, Deleted: 3}

// restoreRows seeds the run on a volume, copies it to bucket, restores it into dir and boots the store there, as the
// drill does on Fly, returning the bucket's keys after the boot.
func restoreRows(ctx context.Context, lost, bucket, dir string) ([]string, error) {
	logger := logging.New(io.Discard)
	if _, err := run.Seed(ctx, lost, 4); err != nil {
		return nil, err
	}
	if err := replica.New(config.Replica{Dir: bucket}, lost, logger).Sync(ctx); err != nil {
		return nil, err
	}
	copies := replica.New(config.Replica{Dir: bucket}, dir, logger)
	if _, err := copies.Restore(ctx); err != nil {
		return nil, err
	}
	data, err := store.Open(ctx, dir, time.Now(), copies.Erase)
	if err != nil {
		return nil, err
	}
	if err := data.Close(); err != nil {
		return nil, err
	}
	return copies.ListKeys(ctx)
}

func TestARestoredRunVerifies(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	keys, err := restoreRows(t.Context(), t.TempDir(), t.TempDir(), dir)
	if err != nil {
		t.Fatal(err)
	}
	v, err := run.Verify(t.Context(), dir, keys, 4)
	if err != nil || v.Problems != 0 || v.Kept != run.Tenants-run.Deleted || v.Erased != run.Deleted {
		t.Fatalf("Verify = %+v, %v; want every kept file whole and every deleted user erased", v, err)
	}
}

// Verify catches what a broken restore leaves: a row that differs, a deleted user's file that came back, or a copy
// of it still in the bucket.
func TestVerifyFindsWhatARestoreBroke(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	keys, err := restoreRows(t.Context(), t.TempDir(), t.TempDir(), dir)
	if err != nil {
		t.Fatal(err)
	}
	db, err := store.OpenTenant(t.Context(), store.FormatTenantFilePath(dir, run.FormatUser(run.Tenants-1)))
	if err == nil {
		err = db.Write(t.Context(), func(tx *sql.Tx) error {
			_, err := tx.ExecContext(t.Context(), "UPDATE drill_rows SET body = x'00' WHERE id = 1")
			return err
		})
		err = errors.Join(err, db.Close())
	}
	if err != nil {
		t.Fatal(err)
	}
	keys = append(keys, replica.FormatTenantKey(run.FormatUser(0)))
	v, err := run.Verify(t.Context(), dir, keys, 4)
	if err != nil || v.Problems != 2 || v.Kept != run.Tenants-run.Deleted-1 {
		t.Fatalf("Verify = %+v, %v; want a changed file and a deleted user's copy found", v, err)
	}
}

// A process as server/harden leaves it passes; each id of root's, a capability, a core file limit, a dumpable process,
// or a data entry another user may read fails, as does a report the agent read nothing into.
func TestAProcessIsHardenedOnlyAsServerHardenLeavesIt(t *testing.T) {
	t.Parallel()
	hardened := synthetic.Process{
		UID: "65532 65532 65532 65532", GID: "65532 65532 65532 65532", NoNewPrivs: "0", CapEff: "0000000000000000",
		CapPrm: "0000000000000000", CoreLimit: "0 0 bytes", Undumpable: true, Entries: 3,
	}
	for name, tc := range map[string]struct {
		change func(*synthetic.Process)
		ok     bool
	}{
		"as server/harden leaves it": {func(*synthetic.Process) {}, true},
		"a saved uid of root's":      {func(p *synthetic.Process) { p.UID = "65532 65532 0 65532" }, false},
		"a gid of root's":            {func(p *synthetic.Process) { p.GID = "0 65532 65532 65532" }, false},
		"root's group":               {func(p *synthetic.Process) { p.Groups = "0" }, false},
		"no uid read":                {func(p *synthetic.Process) { p.UID = "" }, false},
		"a capability kept":          {func(p *synthetic.Process) { p.CapPrm = "0000000000000400" }, false},
		"no capability read":         {func(p *synthetic.Process) { p.CapEff = "" }, false},
		"a core file allowed":        {func(p *synthetic.Process) { p.CoreLimit = "0 unlimited bytes" }, false},
		"dumpable":                   {func(p *synthetic.Process) { p.Undumpable = false }, false},
		"an exposed entry":           {func(p *synthetic.Process) { p.Exposed = 1 }, false},
		"no entry read":              {func(p *synthetic.Process) { p.Entries = 0 }, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			p := hardened
			tc.change(&p)
			if err := errors.Join(p.CheckHardened(), p.CheckUnexposed()); (err == nil) != tc.ok {
				t.Errorf("%s: %v, want ok %v", p, err, tc.ok)
			}
		})
	}
}
