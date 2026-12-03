package main

import (
	"context"
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/cmd/drill/synthetic"
	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/flyctl"
	"telephone.computer/tools/internal/git"
)

// fixtureApp is the app testdata/fly.toml names.
const fixtureApp = "telephone-computer-staging-v3-fixture"

// A drill rehearses one commit throughout, HEAD's as committed, the branch under drill and not main: it reads the app
// from that commit's server/fly.toml, as flyctl at mise.toml's pin parses it, and builds the image and the agent from
// it, never from the work tree's edits or new files. Its image is tagged as a rehearsal (flyctl.FormatDrillTag), never
// as deploy:staging tags a release of that commit, the log names the commit, and the export is gone once the drill has
// them.
func TestADrillRehearsesHEADsCommitThroughout(t *testing.T) {
	t.Parallel()
	config, err := os.ReadFile(filepath.Join("testdata", "fly.toml"))
	if err != nil {
		t.Fatal(err)
	}
	r := fixture.NewRepo(t)
	r.Commit("main", map[string]string{"server/fly.toml": "app = \"main\"\n"})
	r.RunGit("checkout", "--quiet", "-b", "work")
	committed := map[string]string{
		"server/fly.toml": string(config), "server/store/control/0005_deferred_first_due.sql": "-- work's 0005\n",
	}
	head := r.Commit("Number the deferred table 0005", committed)
	fixture.Write(t, r.Dir, map[string]string{
		"server/fly.toml": "app = \"edited\"\n", "server/store/control/0006_new.sql": "-- not committed\n",
	})
	dir := t.TempDir()
	var ran []fixture.RunnerCall
	var out strings.Builder
	run := synthetic.Run{Name: synthetic.Prefix + "test", Tenants: 3, Deleted: 1}
	got, err := prepareDrill(t.Context(), r.Dir, run, dir, &out, showCommands(t, fixture.FakeRunner(t, &ran)))
	if err != nil {
		t.Fatal(err)
	}
	commit := git.Commit{Hash: head}
	if got.app.Name != fixtureApp || got.app.Region != "sin" || got.app.VM[0].Size != "shared-cpu-1x" ||
		!slices.Equal(got.app.volumeArgs, []string{"--size", "1", "--scheduled-snapshots=false"}) {
		t.Errorf("read %+v; want testdata/fly.toml's app, region, VM and mount", got.app)
	}
	if want := "s3://telephone-computer-staging-v3-fixture-backups/" + run.Name; got.replica != want {
		t.Errorf("replica = %q; want the run's prefix in the app's bucket, %q", got.replica, want)
	}
	if want := flyctl.FormatImage(fixtureApp, flyctl.FormatDrillTag(commit)); got.image != want {
		t.Errorf("image = %q; want a rehearsal's, %q", got.image, want)
	}
	if want := filepath.Join(dir, "drill-agent"); got.agent != want {
		t.Errorf("agent = %q; want %q", got.agent, want)
	}
	want := [][]string{
		append([]string{"fly"}, flyctl.BuildShow()...),
		append([]string{"fly"}, flyctl.BuildRehearsal(commit)...),
		{"go", "build", "-ldflags=-s -w", "-o", got.agent, "./tools/cmd/drill/agent"},
	}
	if commands := listCommands(ran); !slices.EqualFunc(commands, want, slices.Equal) {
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
	for _, name := range []string{commit.FormatLabel(), "Number the deferred table 0005"} {
		if !strings.Contains(out.String(), name) {
			t.Errorf("logged %q; want it to name %q", out.String(), name)
		}
	}
}

// closed is a base URL at a port of this machine where nothing listens.
const closed = "http://127.0.0.1:9"

// showCommands returns record, which also runs flyctl.BuildShow's command for real, at mise.toml's pin, and offline. It
// parses the file alone: run once with the network denied (sandbox-exec, deny network*), it answered in full. It wants
// a token before it parses, though, so it gets one that is none, in a home of the test's own where no login of this
// machine's is read, with no update check. Every base URL it reads points at closed, so whatever it might send never
// leaves the machine.
func showCommands(t *testing.T, record command.Runner) command.Runner {
	if !command.IsInstalled("fly") {
		t.Fatal("fly is not on PATH; run the tests through mise")
	}
	home := t.TempDir()
	return func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		err := record(ctx, spec, name, args...)
		if err != nil || !slices.Equal(args, flyctl.BuildShow()) {
			return err
		}
		spec.Env = append(spec.Env, "HOME="+home, "FLY_ACCESS_TOKEN=not-a-token", "FLY_API_TOKEN=",
			"FLY_NO_UPDATE_CHECK=1", "FLY_API_BASE_URL="+closed, "FLY_FLAPS_BASE_URL="+closed,
			"FLY_METRICS_BASE_URL="+closed)
		return command.Run(ctx, spec, name, args...)
	}
}

// listCommands returns the commands ran holds, each its name then its arguments.
func listCommands(ran []fixture.RunnerCall) [][]string {
	var all [][]string
	for _, c := range ran {
		all = append(all, c.Args)
	}
	return all
}
