//go:build unix

package store

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"telephone.computer/server/store/tenant"
	"telephone.computer/shared/harness/encoder"
	"telephone.computer/shared/harness/killer"
	"telephone.computer/shared/searchtext/rebuild"
)

// A kill inside a step leaves its file at the cursor before it, and one between steps at the cursor after the last:
// the next run resumes there, and search finds the same memories throughout.
func TestAMemorySearchRebuildResumesAfterAProcessKill(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		cursor int64
	}{
		{"inside a step", 0},
		{"between steps", rebuild.Batch},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "tenant.db")
			if _, child := killer.ParseChild(t.Name()); !child {
				memories := numbered(130)
				memories[0].Content, memories[6].Content, memories[129].Content = "matchword", "matchword", "matchword"
				seedPendingSearch(t, path, memories)
			}
			migrations := encoder.CopyMigrations(t, tenant.Migrations, searchWithRebuild, 8)
			killer.Crash(t, path, func(t testing.TB, path string) {
				calls := 0
				f := openSearchFixture(t, path, migrations, func(format int64) {
					if calls++; tc.cursor == 0 && format == 8 && calls == 3 {
						if err := syscall.Kill(os.Getpid(), syscall.SIGKILL); err != nil {
							t.Error(err)
						}
					}
				})
				stepSearchRebuild(t, f)
				if tc.cursor == 0 {
					t.Error("the process survived the kill inside the step")
				}
			})
			f := openSearchFixture(t, path, migrations, encoder.IgnoreFormat)
			defer closeSearchFixture(t, f)
			assertSearchProgress(t, f, [5]int64{7, 8, 8, tc.cursor, 130})
			want := []string{"m000000", "m000006", "m000129"}
			assertMatching(t, f, `"matchword"*`, `"eightword"*`, 10, want...)
			finishSearchRebuild(t, f)
			assertSearchProgress(t, f, [5]int64{7, 8, 8, 130, 130})
			assertMatching(t, f, `"matchword"*`, `"eightword"*`, 10, want...)
		})
	}
}
