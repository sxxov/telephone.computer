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

	"telephone.computer/tools/drill/synthetic"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
)

// flyConfig is what the fake flyctl answers fly config show with: the app as a server/fly.toml makes it.
const flyConfig = `{"app": "telephone-computer-staging-v3", "primary_region": "sin",
	"env": {"REPLICA": "s3://backups/data"}, "vm": [{"size": "shared-cpu-1x", "memory": "256mb"}],
	"mounts": [{"destination": "/data", "initial_size": "1gb"}]}`

// A drill rehearses one commit throughout, HEAD's as committed, the branch under drill and not main: it reads the app
// from that commit's server/fly.toml, and builds the image and the agent from it, never from the work tree's edits or
// new files. The image's tag is drill- and the commit's label, never the tag deploy:staging pushes for that commit, the
// log names the commit, and the export is gone once the drill has them.
func TestADrillRehearsesHEADsCommitThroughout(t *testing.T) {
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
	run := synthetic.Run{Name: synthetic.Prefix + "test", Tenants: 3, Deleted: 1}
	got, err := prepare(t.Context(), r.Dir, run, dir, &out, answering(fixture.Runner(t, &ran)))
	if err != nil {
		t.Fatal(err)
	}
	label := git.Label(head)
	if got.app.Name != "telephone-computer-staging-v3" || got.replica != "s3://backups/"+run.Name {
		t.Errorf("app %q, replica %q; want flyConfig's app, and the run's prefix in its bucket", got.app.Name, got.replica)
	}
	if want := "registry.fly.io/telephone-computer-staging-v3:drill-" + label; got.image != want {
		t.Errorf("image = %q; want %q", got.image, want)
	}
	if want := filepath.Join(dir, "drill-agent"); got.agent != want {
		t.Errorf("agent = %q; want %q", got.agent, want)
	}
	want := [][]string{
		{"fly", "config", "show", "--local", "--config", "server/fly.toml"},
		{"fly", "deploy", "--config", "server/fly.toml", "--build-only", "--push", "--remote-only", "--image-label",
			"drill-" + label},
		{"go", "build", "-trimpath", "-ldflags=-s -w", "-o", got.agent, "./tools/drill/agent"},
	}
	if commands := commands(ran); !slices.EqualFunc(commands, want, slices.Equal) {
		t.Errorf("ran %q; want %q", commands, want)
	}
	for _, c := range ran {
		if !maps.Equal(c.Files, committed) {
			t.Errorf("%q ran on %q; want HEAD's %q", c.Args, c.Files, committed)
		}
		if _, err := os.Stat(c.Dir); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%q ran in %s, which is still there once the drill had the build: %v", c.Args, c.Dir, err)
		}
	}
	for _, name := range []string{label, "Number the deferred table 0005"} {
		if !strings.Contains(out.String(), name) {
			t.Errorf("logged %q; want it to name %q", out.String(), name)
		}
	}
}

// answering is record, which also answers fly config show with flyConfig.
func answering(record command.Runner) command.Runner {
	return func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		err := record(ctx, spec, name, args...)
		if err != nil || !slices.Equal(args[:min(2, len(args))], []string{"config", "show"}) {
			return err
		}
		_, err = io.WriteString(spec.Stdout, flyConfig)
		return err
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
