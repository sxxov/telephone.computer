package main

import (
	"context"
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
)

// committed is main's tree in each test's repository: the deploy's configuration and a migration.
var committed = map[string]string{
	"server/fly.toml":                        "app = \"main\"\n",
	"server/store/control/0004_identity.sql": "-- main's 0004\n",
}

// shipped is what a fake flyctl was run on: its folder, its arguments, and the files the folder held then.
type shipped struct {
	dir   string
	args  []string
	files map[string]string
}

// record is a flyctl that runs nothing and keeps what it was run on in s.
func record(s *shipped) flyctl {
	return func(_ context.Context, dir string, args ...string) error {
		s.dir, s.args, s.files = dir, args, map[string]string{}
		return filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return err
			}
			data, err := os.ReadFile(path)
			rel, relErr := filepath.Rel(dir, path)
			s.files[filepath.ToSlash(rel)] = string(data)
			return errors.Join(err, relErr)
		})
	}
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
			r.Git("checkout", "--quiet", "-b", "work")
			r.Git("rm", "--quiet", "server/store/control/0004_identity.sql")
			r.Commit("work", map[string]string{"server/store/control/0004_deferred_first_due.sql": "-- work's 0004\n"})
			return r.Dir
		},
		"another worktree, on a branch with an edit": func(t *testing.T, r *fixture.Repo) string {
			r.Git("branch", "work")
			tree := filepath.Join(t.TempDir(), "work")
			r.Git("worktree", "add", "--quiet", tree, "work")
			fixture.Write(t, tree, map[string]string{"server/fly.toml": "app = \"edited\"\n"})
			return tree
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			r := fixture.NewRepo(t)
			main := r.Commit("main", committed)
			var got shipped
			if err := deploy(t.Context(), change(t, r), Options{}, io.Discard, record(&got)); err != nil {
				t.Fatal(err)
			}
			if !maps.Equal(got.files, committed) {
				t.Errorf("shipped %q; want main's %q", got.files, committed)
			}
			want := []string{
				"deploy", "--config", "server/fly.toml", "--remote-only", "--ha=false", "--image-label", main[:12],
			}
			if !slices.Equal(got.args, want) {
				t.Errorf("ran fly %q; want fly %q", got.args, want)
			}
			if _, err := os.Stat(got.dir); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("the export %s is still there once flyctl returned: %v", got.dir, err)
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
	ran := false
	err := deploy(t.Context(), r.Dir, Options{DryRun: true}, &out, func(context.Context, string, ...string) error {
		ran = true
		return nil
	})
	if err != nil || ran {
		t.Fatalf("deploy -dry-run = %v, and ran flyctl: %t", err, ran)
	}
	for _, want := range []string{main[:12], "Ship the identity tables", "--image-label " + main[:12]} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("printed %q; want it to name %q", out.String(), want)
		}
	}
}
