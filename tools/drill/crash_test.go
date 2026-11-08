package main

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

	"telephone.computer/tools/internal/command"
)

// crashedMachine is the drill machine whose log, as fly logs --no-tail printed it once its server had crashed and it
// had stopped, testdata/crashed.log holds.
const crashedMachine = "0123456789abcd"

// A drill machine's crash is read from the log Fly keeps for the machine once it has stopped (fly logs --no-tail), not
// from a log followed from just before the crash, which on Fly can start too late to see the crash's lines: a stopped
// machine logs nothing more. With the monitor's crashed line and Fly's exit with code 2 there, the crash passes; with
// Fly's exit alone, it fails. Either way crash then starts the machine again and waits until its server serves, so the
// drill's purge still runs on it.
func TestACrashIsReadFromTheStoppedMachinesLog(t *testing.T) {
	t.Parallel()
	recorded, err := os.ReadFile(filepath.Join("testdata", "crashed.log"))
	if err != nil {
		t.Fatal(err)
	}
	_, flys, _ := strings.Cut(string(recorded), "\n") // the crashed line is the first
	for _, tc := range []struct {
		name   string
		logged string // what fly logs --no-tail prints
		fails  string // what crash's error says, or "" when it passes
	}{
		{name: "the monitor's crashed line and Fly's exit", logged: string(recorded)},
		{name: "Fly's exit alone", logged: flys, fails: "the crash's lines did not reach fly logs"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				fake := &stoppedFly{logged: tc.logged}
				var out strings.Builder
				f := &fly{app: app{Name: fixtureApp}, log: &out, runner: fake.run}
				err := crash(t.Context(), f, crashedMachine, "drill-agent", &out)
				if tc.fails == "" && err != nil || tc.fails != "" && (err == nil || !strings.Contains(err.Error(), tc.fails)) {
					t.Errorf("crash: %v; want an error saying %q (none if empty). It logged:\n%s", err, tc.fails, out.String())
				}
				started := slices.Index(fake.ran, "machine start "+crashedMachine)
				serving := slices.Index(fake.ran, "ssh console --machine "+crashedMachine+" --quiet --command "+agentPath+
					" wait -serving")
				if started < 0 || serving < started {
					t.Errorf("ran %q; want the machine started again, then its server waited for", fake.ran)
				}
			})
		})
	}
}

// stoppedFly answers flyctl as Fly answers once a drill machine's server has crashed and the machine has stopped: the
// agent's crash says what it did, fly logs --no-tail prints logged, and a log followed from before the crash prints
// nothing, as on Fly when it starts too late. Every other agent command prints {}, and every other command nothing.
// ran holds each command's arguments, without --app.
type stoppedFly struct {
	logged string
	mu     sync.Mutex
	ran    []string
}

func (s *stoppedFly) run(_ context.Context, spec command.Spec, _ string, args ...string) error {
	if i := slices.Index(args, "--app"); i >= 0 {
		args = slices.Delete(slices.Clone(args), i, i+2)
	}
	s.mu.Lock()
	s.ran = append(s.ran, strings.Join(args, " "))
	s.mu.Unlock()
	var answer string
	switch {
	case slices.Contains(args, agentPath+" crash"):
		answer = `{"Did":["sent SIGQUIT to the server"]}`
	case slices.Contains(args, "--command"):
		answer = "{}"
	case args[0] == "logs" && slices.Contains(args, "--no-tail"):
		answer = s.logged
	}
	if spec.Stdout == nil {
		return nil
	}
	_, err := io.WriteString(spec.Stdout, answer)
	return err
}
