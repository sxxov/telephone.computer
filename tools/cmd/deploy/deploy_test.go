package main

import (
	"errors"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/flyctl"
	"telephone.computer/tools/internal/git"
)

// committed is main's tree in each test's repository: the deploy's configuration and a migration.
var committed = map[string]string{
	"server/fly.toml":                        "app = \"main\"\n",
	"server/store/control/0004_identity.sql": "-- main's 0004\n",
}

// deploy:staging ships main's commit as committed, whatever the folder it runs in holds: an edit or a file not
// committed, a branch whose migration 0004 main never had, or another worktree. The image is labelled with main's
// hash, and the export is gone once flyctl returns.
func TestStagingShipsMainAsCommitted(t *testing.T) {
	t.Parallel()
	for name, change := range map[string]func(t *testing.T, r *fixture.Repo) (dir string){
		"main, with an edit and a new file": func(t *testing.T, r *fixture.Repo) string {
			fixture.Write(t, r.Dir, map[string]string{
				"server/fly.toml": "app = \"edited\"\n", "server/store/control/0005_new.sql": "-- not committed\n",
			})
			return r.Dir
		},
		"a branch whose 0004 main never had": func(t *testing.T, r *fixture.Repo) string {
			r.RunGit("checkout", "--quiet", "-b", "work")
			r.RunGit("rm", "--quiet", "server/store/control/0004_identity.sql")
			r.Commit("work", map[string]string{"server/store/control/0004_deferred_first_due.sql": "-- work's 0004\n"})
			return r.Dir
		},
		"another worktree, on a branch with an edit": func(t *testing.T, r *fixture.Repo) string {
			r.RunGit("branch", "work")
			tree := filepath.Join(t.TempDir(), "work")
			r.RunGit("worktree", "add", "--quiet", tree, "work")
			fixture.Write(t, tree, map[string]string{"server/fly.toml": "app = \"edited\"\n"})
			return tree
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := fixture.NewRepo(t)
			main := r.Commit("main", committed)
			var ran []fixture.RunnerCall
			if err := deploy(t.Context(), change(t, r), Options{}, io.Discard, fixture.FakeRunner(t, &ran)); err != nil {
				t.Fatal(err)
			}
			if len(ran) != 1 {
				t.Fatalf("ran %d commands; want flyctl once", len(ran))
			}
			if !maps.Equal(ran[0].Files, committed) {
				t.Errorf("shipped %q; want main's %q", ran[0].Files, committed)
			}
			if want := append([]string{"fly"}, flyctl.BuildRelease(git.Commit{Hash: main})...); !slices.Equal(ran[0].Args, want) {
				t.Errorf("ran %q; want %q", ran[0].Args, want)
			}
			if _, err := os.Stat(ran[0].Dir); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("the export %s is still there once flyctl returned: %v", ran[0].Dir, err)
			}
		})
	}
}

// A dry run names main's commit and the command it would run, and exports and runs nothing.
func TestADryRunShipsNothing(t *testing.T) {
	t.Parallel()
	r := fixture.NewRepo(t)
	main := r.Commit("Ship the identity tables", committed)
	var out strings.Builder
	var ran []fixture.RunnerCall
	if err := deploy(t.Context(), r.Dir, Options{DryRun: true}, &out, fixture.FakeRunner(t, &ran)); err != nil || ran != nil {
		t.Fatalf("deploy -dry-run = %v, and ran %+v", err, ran)
	}
	release := "fly " + strings.Join(flyctl.BuildRelease(git.Commit{Hash: main}), " ")
	for _, want := range []string{git.FormatCommitLabel(main), "Ship the identity tables", release} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("printed %q; want it to name %q", out.String(), want)
		}
	}
}
