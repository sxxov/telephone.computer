package replica_test

import (
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/server/config"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// Hold answers once the bucket holds the tenant file's writes so far, with no pass run, so a restore brings them back;
// a copy that fails answers Unavailable, saying the change stands, and logs the failure; and a user with no file holds
// nothing.
func TestHoldCopiesATenantFileAtOnce(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		// broken makes the snapshots' directory a file, so every copy fails.
		broken bool
		user   string
	}{
		"a file the bucket takes": {user: users[0]},
		"a copy that fails":       {user: users[0], broken: true},
		"a user with no file":     {user: "00000000-0000-4000-8000-0000000000ff"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx := t.Context()
			bucket, dir := t.TempDir(), t.TempDir()
			if err := makeVolume(ctx, dir); err != nil {
				t.Fatal(err)
			}
			if err := disk.AddRow(ctx, store.FormatTenantFilePath(dir, users[0]), "held"); err != nil {
				t.Fatal(err)
			}
			if tc.broken {
				if err := os.WriteFile(filepath.Join(dir, replica.TmpName), nil, 0o600); err != nil {
					t.Fatal(err)
				}
			}
			log := sink.New(t)
			err := replica.New(config.Replica{Dir: bucket}, dir, logging.New(log)).Hold(ctx, tc.user)
			if tc.broken {
				var refused *connect.Error
				if !errors.As(err, &refused) || refused.Code() != connect.CodeUnavailable ||
					!errors.Is(err, replica.ErrNotHeld) {
					t.Errorf("Hold = %v; want Unavailable, %v", err, replica.ErrNotHeld)
				}
				sink.Clean(t, log, sink.FormatLine(slog.LevelError, replica.Failed)+`,"set"`)
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			found, err := disk.ReadRows(ctx, filepath.Join(bucket, filepath.FromSlash(replica.FormatTenantKey(users[0]))))
			held := slices.Contains(found, "held")
			if tc.user == users[0] && (err != nil || !held) {
				t.Errorf("the bucket's copy holds %v, %v; want the row written before Hold", found, err)
			}
			if tc.user != users[0] && !errors.Is(err, os.ErrNotExist) {
				t.Errorf("the bucket's copy holds %v, %v; want none, since Hold copies no other user's file", found, err)
			}
		})
	}
}
