package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"time"

	"telephone.computer/server/alert"
	"telephone.computer/server/config"
	"telephone.computer/server/replica"
	"telephone.computer/server/sentry"
	"telephone.computer/shared/direct"
	"telephone.computer/shared/logging"
	"telephone.computer/tools/cmd/drill/synthetic"
)

// alertWait bounds how long the drill waits for a step's alerts: control.db's copy lags alert.ControlLagMax before the
// next check, one each alert.Every, logs it, with two more checks' room for the pass in flight and the line's way to
// fly logs.
const alertWait = alert.ControlLagMax + 3*alert.Every

// notSent is server/sentry's line for a report Sentry did not take.
const notSent = `"msg":"` + sentry.NotSent + `"`

// steps are the agent's provoke steps, each with the messages of the alerts it makes fire.
var steps = []struct {
	step   string
	alerts []string
}{
	{"slow", []string{replica.SlowPass}},
	{"late", []string{alert.DiskFull, alert.Lags, alert.Late}},
}

// checkAlerts makes each alert fire once on machine, following its log, and prints the line each logged, which the
// server also reported to Sentry. It undoes what it did to the volume, however it ends.
func checkAlerts(ctx context.Context, f *fly, machine string, out io.Writer) (err error) {
	logs, stop := f.follow(ctx, machine)
	defer func() {
		var undone synthetic.Provoked
		err = errors.Join(err, f.callAgent(context.WithoutCancel(ctx), machine, &undone, "provoke", "-step", "undo"), stop())
	}()
	for _, s := range steps {
		var p synthetic.Provoked
		start := time.Now()
		if err := f.callAgent(ctx, machine, &p, "provoke", "-step", s.step); err != nil {
			return err
		}
		_, _ = fmt.Fprintf(out, "provoked: %s\n", strings.Join(p.Did, "; "))
		waiting, cancel := context.WithTimeout(ctx, alertWait)
		pollErr := synthetic.Poll(waiting, 10*time.Second, func() (bool, error) {
			for _, message := range s.alerts {
				if logs.findLine(`"msg":"`+message+`"`) == "" {
					return false, nil
				}
			}
			return true, nil
		})
		cancel()
		for _, message := range s.alerts {
			line := logs.findLine(`"msg":"` + message + `"`)
			if line == "" {
				line = "did not fire"
			}
			_, _ = fmt.Fprintf(out, "  alert %q after %s: %s\n", message, time.Since(start).Round(time.Second), line)
		}
		if pollErr != nil {
			return fmt.Errorf("an alert did not fire within %s: %w", alertWait, pollErr)
		}
	}
	return nil
}

// alertLines keeps what fly logs prints, or a logger writes, for find.
type alertLines struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *alertLines) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

// countMatches returns how many times s appears.
func (l *alertLines) countMatches(s string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Count(l.buf.String(), s)
}

// findLine returns the JSON of the first line holding s, without fly's prefix, or nothing.
func (l *alertLines) findLine(s string) string {
	l.mu.Lock()
	defer l.mu.Unlock()
	for line := range strings.Lines(l.buf.String()) {
		if strings.Contains(line, s) {
			if start := strings.IndexByte(line, '{'); start >= 0 {
				line = line[start:]
			}
			return strings.TrimSpace(line)
		}
	}
	return ""
}

// checkSent fails if a line says Sentry did not take a report (notSent), quoting the first.
func (l *alertLines) checkSent() error {
	if line := l.findLine(notSent); line != "" {
		return fmt.Errorf("a report was not sent to Sentry: %s", line)
	}
	return nil
}

// alertDeployment checks how the server is deployed beside machine's server: no volume of the app has Fly's scheduled
// snapshots or keeps a snapshot, and the bucket keeps no versions, since an older copy would bring back a deleted
// account or removed access. It prints what else the server's environment sets, beside what server/config reads (whose
// Load refuses its Runtime variables outside dev), a tuning variable and Fly's own.
func alertDeployment(ctx context.Context, f *fly, machine string, out io.Writer) error {
	var d synthetic.Deployment
	if err := f.callAgent(ctx, machine, &d, "deployment"); err != nil {
		return err
	}
	listed, err := f.runFly(ctx, "volumes", "list", "--json")
	if err != nil {
		return err
	}
	var volumes []struct {
		ID         string `json:"id"`
		AutoBackup bool   `json:"auto_backup_enabled"`
	}
	if err := json.Unmarshal(listed, &volumes); err != nil {
		return err
	}
	var snapshotted, kept []string
	for _, v := range volumes {
		if v.AutoBackup {
			snapshotted = append(snapshotted, v.ID)
		}
		snapshots, err := f.runFly(ctx, "volumes", "snapshots", "list", v.ID, "--json")
		if err != nil {
			return err
		}
		var s []struct{ ID string }
		if err := json.Unmarshal(snapshots, &s); err != nil {
			return err
		}
		if len(s) > 0 {
			kept = append(kept, fmt.Sprintf("%s (%d)", v.ID, len(s)))
		}
	}
	_, _ = fmt.Fprintf(out, "deployment: bucket versioning %q; %d volumes, scheduled snapshots on %q, snapshots kept on "+
		"%q; other variables set: %q\n", d.Versioning, len(volumes), snapshotted, kept, d.Others)
	if d.Versioning != "" || len(snapshotted) > 0 || len(kept) > 0 {
		err = errors.New("the bucket keeps versions or a volume keeps snapshots: an older copy would bring back deleted " +
			"accounts")
	}
	return err
}

// forced stands in for the value of the panic report logs: its type is what a panic's line and event carry.
type forced struct{}

// reportAlert logs a panic as server/api's recovery logs one, its value's type and the frames, through a logger that
// reports to the Sentry project fly.toml names, as environment's drill, and prints whether Sentry took the report.
// What an event holds is server/sentry's tests'; this shows Sentry takes the envelope.
func reportAlert(ctx context.Context, a flyApp, out io.Writer) error {
	reports, err := config.ParseReportsDSN(a.Env["SENTRY_DSN"])
	if err != nil {
		return fmt.Errorf("SENTRY_DSN in fly.toml: %w", err)
	}
	reports.Environment = formatAlertEnvironment(a)
	var log alertLines
	client, err := sentry.New(reports, &http.Client{Transport: direct.NewTransport()}, logging.New(&log))
	if err != nil {
		return err // the drill was built without -trimpath, as mise never builds it
	}
	logging.MakeReporting(&log, client).ErrorContext(ctx, logging.Panicked,
		logging.Attr.LogPanic(reflect.TypeFor[forced]()), logging.Attr.LogStack())
	closing, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	err = errors.Join(client.Close(closing), log.checkSent())
	if line := log.findLine(`"msg":"` + logging.Panicked + `"`); line == "" {
		err = errors.Join(err, errors.New("the panic was not logged"))
	}
	if err == nil {
		_, _ = fmt.Fprintf(out, "logged a panic: Sentry took its report, environment %s\n", reports.Environment)
	}
	return err
}

// formatAlertEnvironment returns the Sentry environment drill machines and the logged panic report as: fly.toml's,
// marked as a drill's.
func formatAlertEnvironment(a flyApp) string { return a.Env["SENTRY_ENVIRONMENT"] + "-drill" }
