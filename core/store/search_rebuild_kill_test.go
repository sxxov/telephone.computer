//go:build unix

package store

import (
	"path/filepath"
	"testing"

	"telephone.computer/shared/harness/encoder"
	"telephone.computer/shared/harness/killer"
	"telephone.computer/shared/tokenizer/rebuild"
)

func TestSearchRebuildResumesAfterAProcessKill(t *testing.T) {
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
			path := filepath.Join(killer.MakeParentDir(t), "core.sqlite")
			var rowids []int64
			if _, child := killer.ParseChild(t.Name()); !child {
				messages := makeNumbered(130)
				messages[0].Text, messages[6].Text, messages[129].Text = "matchword", "matchword", "matchword"
				rowids = seedPendingSearch(t, path, messages)
			}
			migrations := encoder.CopyMigrations(t, Migrations, afterEveryMigration, 8)
			killer.Crash(t, path, func(t testing.TB, path string) {
				calls := 0
				s := openSearchFixture(t, path, migrations, func(format int64) {
					if tc.cursor == 0 && format == 8 {
						calls++
						if calls == 3 {
							if err := killer.CrashNow(); err != nil {
								t.Error(err)
							}
						}
					}
				})
				startSearchRebuild(t, s)
				if tc.cursor == 0 {
					t.Error("the process survived the in-step kill point")
				}
			})
			s := openSearchFixture(t, path, migrations, encoder.IgnoreFormat)
			defer closeSearchFixture(t, s)
			assertSearchProgress(t, s, [5]int64{7, 8, 8, tc.cursor, 130})
			want := []int64{rowids[129], rowids[6], rowids[0]}
			assertRebuildMatches(t, s, "matchword", "eightword", 10, want)
			if tc.cursor == 0 {
				startSearchRebuild(t, s)
			}
			finishSearchRebuild(t, s)
			assertSearchProgress(t, s, [5]int64{7, 8, 8, 130, 130})
			assertRebuildMatches(t, s, "matchword", "eightword", 10, want)
		})
	}
}
