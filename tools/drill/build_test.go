package main

import (
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

// A drill rehearses HEAD's commit as committed, the branch under drill and not main: the image and the agent build
// from an export of it, never from the work tree's edits or new files. The image is labelled with the commit, the log
// names it, and the export is gone once both are built.
func TestADrillBuildsHEADsCommitAsCommitted(t *testing.T) {
	t.Parallel()
	r := fixture.NewRepo(t)
	r.Commit("main", map[string]string{"server/fly.toml": "app = \"main\"\n"})
	r.Git("checkout", "--quiet", "-b", "work")
	committed := map[string]string{
		"server/fly.toml": "app = \"main\"\n", "server/store/control/0005_deferred_first_due.sql": "-- work's 0005\n",
	}
	head := r.Commit("Number the deferred table 0005", committed)
	fixture.Write(t, r.Dir, map[string]string{
		"server/fly.toml": "app = \"edited\"\n", "server/store/control/0006_new.sql": "-- not committed\n",
	})
	dir := t.TempDir()
	var ran []fixture.Ran
	var out strings.Builder
	image, agent, err := build(t.Context(), r.Dir, "telephone-computer-staging-v3", dir, &out, fixture.Runner(t, &ran))
	if err != nil {
		t.Fatal(err)
	}
	label := head[:12]
	if want := "registry.fly.io/telephone-computer-staging-v3:" + label; image != want {
		t.Errorf("image = %q; want %q", image, want)
	}
	if want := filepath.Join(dir, "drill-agent"); agent != want {
		t.Errorf("agent = %q; want %q", agent, want)
	}
	want := [][]string{
		{"fly", "deploy", "--config", "server/fly.toml", "--build-only", "--push", "--remote-only", "--image-label", label},
		{"go", "build", "-trimpath", "-ldflags=-s -w", "-o", agent, "./tools/drill/agent"},
	}
	if got := commands(ran); !slices.EqualFunc(got, want, slices.Equal) {
		t.Errorf("ran %q; want %q", got, want)
	}
	for _, c := range ran {
		if !maps.Equal(c.Files, committed) {
			t.Errorf("%s ran on %q; want HEAD's %q", c.Args[0], c.Files, committed)
		}
		if _, err := os.Stat(c.Dir); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s ran in %s, which is still there once the build returned: %v", c.Args[0], c.Dir, err)
		}
	}
	for _, name := range []string{label, "Number the deferred table 0005"} {
		if !strings.Contains(out.String(), name) {
			t.Errorf("logged %q; want it to name %q", out.String(), name)
		}
	}
}

// commands are the commands ran holds, each its name then its arguments.
func commands(ran []fixture.Ran) [][]string {
	var all [][]string
	for _, c := range ran {
		all = append(all, c.Args)
	}
	return all
}
