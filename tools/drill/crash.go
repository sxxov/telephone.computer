package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	"telephone.computer/server/logging"
	"telephone.computer/server/sentry"
	"telephone.computer/tools/drill/synthetic"
	"telephone.computer/tools/internal/command"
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

// crash crashes machine's server for real, with SIGQUIT from the agent and no hook in the server, following the
// machine's log. The server's monitor must log one crashed line with frames, which Sentry takes (no "not sent" line),
// and end with the server's code, 2. What the event holds is the monitor's tests'; this shows a real crash on Fly
// reaches Sentry. A drill machine never restarts, so it stops then, and crash starts it again, uploads the agent onto
// its new root file system, and waits until its server serves.
func crash(ctx context.Context, f *fly, machine, agent string, out io.Writer) error {
	logs := &lines{}
	following, stop := context.WithCancel(ctx)
	var wg sync.WaitGroup
	wg.Go(func() {
		_ = command.Run(following, command.Spec{Stdout: logs}, "fly", "logs", "--app", f.app.Name, "--machine", machine)
	})
	defer func() {
		stop()
		wg.Wait()
	}()
	var p synthetic.Provoked
	if err := f.agent(ctx, machine, &p, "crash"); err != nil {
		return err
	}
	start := time.Now()
	if _, err := f.run(ctx, "machine", "wait", machine, "--state", "stopped", "--wait-timeout", crashWait.String()); err != nil {
		return fmt.Errorf("the machine did not stop after the crash: %w", err)
	}
	stopped := time.Since(start)
	arriving, cancel := context.WithTimeout(ctx, logWait)
	pollErr := synthetic.Poll(arriving, 5*time.Second, func() (bool, error) {
		return logs.find(crashed) != "" && logs.find(mainExited) != "", nil
	})
	cancel()
	line, exited := logs.find(crashed), logs.find(mainExited)
	_, _ = fmt.Fprintf(out, "crashed: %s; the machine stopped %s later\n  the monitor logged: %s\n  Fly logged: %s\n",
		strings.Join(p.Did, "; "), stopped.Round(time.Second), cmp.Or(line, "no crashed line"), cmp.Or(exited, "no exit"))
	var problems []error
	if pollErr != nil {
		problems = append(problems, fmt.Errorf("the crash's lines did not reach fly logs within %s: %w", logWait, pollErr))
	}
	if exited != "" && !strings.HasSuffix(exited, "code: 2") {
		problems = append(problems, fmt.Errorf("the monitor did not end with the crash's code, 2: %s", exited))
	}
	if n := logs.count(`"msg":"` + logging.Crashed + `"`); n > 1 {
		problems = append(problems, fmt.Errorf("the monitor logged %d crashes, want 1", n))
	}
	if notSent := logs.find(notSent); notSent != "" {
		problems = append(problems, fmt.Errorf("the crash's report was not sent to Sentry: %s", notSent))
	}
	if err := errors.Join(problems...); err != nil {
		return err
	}
	return again(ctx, f, machine, agent)
}

// again starts machine once its server has crashed, puts the agent back on it, and waits until the server serves.
func again(ctx context.Context, f *fly, machine, agent string) error {
	if _, err := f.run(ctx, "machine", "start", machine); err != nil {
		return err
	}
	if _, err := f.run(ctx, "machine", "wait", machine, "--state", "started"); err != nil {
		return err
	}
	if err := f.upload(ctx, machine, agent); err != nil {
		return err
	}
	var w synthetic.Waited
	return f.agent(ctx, machine, &w, "wait", "-serving")
}
