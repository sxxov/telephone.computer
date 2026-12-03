package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"telephone.computer/server/sentry"
	"telephone.computer/shared/logging"
	"telephone.computer/tools/cmd/drill/synthetic"
)

const (
	// crashed starts the line the monitor logs for a crash, with its frames: what Sentry gets as one event.
	crashed = `"msg":"` + logging.Crashed + `","panic":"` + logging.CrashType + `","frames":["`
	// mainExited is what Fly's init logs once the machine's own process, the monitor, has ended, with its code.
	mainExited = "Main child exited"
	// crashWait bounds how long the drill waits for the machine to stop after the crash: the monitor sends the crash's
	// report, within sentry.Timeout, before it ends, and Fly stops the machine then.
	crashWait = sentry.Timeout + time.Minute
	// logWait bounds how long the drill waits for the machine's last lines to reach fly logs once it has stopped.
	logWait = time.Minute
)

// crash crashes machine's server for real, with SIGQUIT from the agent and no hook in the server. Once the machine has
// stopped, it reads the log Fly keeps of it (fly.kept) until the crash's lines are there: a log followed from just
// before the crash can start too late to see them, and a stopped machine logs nothing more. The server's monitor must
// log one crashed line with frames, which Sentry takes (no "not sent" line), and end with the server's code, 2. What
// the event holds is the monitor's tests'; this shows a real crash on Fly reaches Sentry. A drill machine never
// restarts, so it stops then, and crash starts it again, uploads the agent onto its new root file system, and waits
// until its server serves, whatever the checks found: the drill's purge runs on it next. When it cannot, the drill
// names the prefix it leaves behind.
func crash(ctx context.Context, f *fly, machine, agent string, out io.Writer) error {
	var p synthetic.Provoked
	if err := f.callAgent(ctx, machine, &p, "crash"); err != nil {
		return err
	}
	start := time.Now()
	if _, err := f.runFly(ctx, "machine", "wait", machine, "--state", "stopped", "--wait-timeout", crashWait.String()); err != nil {
		return fmt.Errorf("the machine did not stop after the crash: %w", err)
	}
	stopped := time.Since(start)
	logs, readErr := &alertLines{}, error(nil)
	arriving, cancel := context.WithTimeout(ctx, logWait)
	pollErr := synthetic.Poll(arriving, 5*time.Second, func() (bool, error) {
		logs, readErr = f.readKept(arriving, machine)
		return readErr == nil && logs.findLine(crashed) != "" && logs.findLine(mainExited) != "", nil
	})
	cancel()
	line, exited := logs.findLine(crashed), logs.findLine(mainExited)
	_, _ = fmt.Fprintf(out, "crashed: %s; the machine stopped %s later\n  the monitor logged: %s\n  Fly logged: %s\n",
		strings.Join(p.Did, "; "), stopped.Round(time.Second), cmp.Or(line, "no crashed line"), cmp.Or(exited, "no exit"))
	problems := []error{logs.checkSent()}
	if pollErr != nil {
		problems = append(problems, fmt.Errorf("the crash's lines did not reach fly logs within %s: %w", logWait,
			errors.Join(pollErr, readErr)))
	}
	if exited != "" && !strings.HasSuffix(exited, "code: 2") {
		problems = append(problems, fmt.Errorf("the monitor did not end with the crash's code, 2: %s", exited))
	}
	if n := logs.countMatches(`"msg":"` + logging.Crashed + `"`); n > 1 {
		problems = append(problems, fmt.Errorf("the monitor logged %d crashes, want 1", n))
	}
	return errors.Join(errors.Join(problems...), crashAgain(ctx, f, machine, agent))
}

// crashAgain starts machine once its server has crashed, puts the agent back on it, and waits until the server serves.
func crashAgain(ctx context.Context, f *fly, machine, agent string) error {
	if _, err := f.runFly(ctx, "machine", "start", machine); err != nil {
		return err
	}
	if _, err := f.runFly(ctx, "machine", "wait", machine, "--state", "started"); err != nil {
		return err
	}
	if err := f.upload(ctx, machine, agent); err != nil {
		return err
	}
	var w synthetic.Waited
	return f.callAgent(ctx, machine, &w, "wait", "-serving")
}
