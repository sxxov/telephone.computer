package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/alert"
	"telephone.computer/server/api"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/sentry"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/tools/drill/synthetic"
	"telephone.computer/tools/internal/command"
)

// alertWait bounds how long the drill waits for a step's alerts: a check a minute, after a minute's lag.
const alertWait = 4 * time.Minute

// notSent is server/sentry's line for a report Sentry did not take.
const notSent = `"msg":"error report not sent"`

// steps are the agent's provoke steps, each with the messages of the alerts it makes fire.
var steps = []struct {
	step   string
	alerts []string
}{
	{"slow", []string{replica.SlowPass}},
	{"late", []string{alert.DiskFull, alert.Lags, alert.Late}},
}

// alerts makes each alert fire once on machine, following its log, and prints the line each logged, which the server
// also reported to Sentry. It undoes what it did to the volume, however it ends.
func alerts(ctx context.Context, f *fly, machine string, out io.Writer) (err error) {
	logs := &lines{}
	following, stop := context.WithCancel(ctx)
	var wg sync.WaitGroup
	wg.Go(func() {
		_ = command.Run(following, command.Spec{Stdout: logs}, "fly", "logs", "--app", f.app.Name, "--machine", machine)
	})
	defer func() {
		var undone synthetic.Provoked
		err = errors.Join(err, f.agent(context.WithoutCancel(ctx), machine, &undone, "provoke", "-step", "undo"))
		stop()
		wg.Wait()
		if line := logs.find(notSent); line != "" {
			err = errors.Join(err, fmt.Errorf("a report was not sent to Sentry: %s", line))
		}
	}()
	for _, s := range steps {
		var p synthetic.Provoked
		start := time.Now()
		if err := f.agent(ctx, machine, &p, "provoke", "-step", s.step); err != nil {
			return err
		}
		_, _ = fmt.Fprintf(out, "provoked: %s\n", strings.Join(p.Did, "; "))
		waiting, cancel := context.WithTimeout(ctx, alertWait)
		pollErr := synthetic.Poll(waiting, 10*time.Second, func() (bool, error) {
			for _, message := range s.alerts {
				if logs.find(`"msg":"`+message+`"`) == "" {
					return false, nil
				}
			}
			return true, nil
		})
		cancel()
		for _, message := range s.alerts {
			line := logs.find(`"msg":"` + message + `"`)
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

// lines keeps what fly logs prints, for find.
type lines struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *lines) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

// find returns the JSON of the first line holding s, without fly's prefix, or nothing.
func (l *lines) find(s string) string {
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

// storage checks what keeps the data beside the server: the bucket keeps no versions, and no volume of the app has
// Fly's scheduled snapshots, since an older copy would bring back a deleted account or removed access.
func storage(ctx context.Context, f *fly, machine string, out io.Writer) error {
	var s synthetic.Storage
	if err := f.agent(ctx, machine, &s, "storage"); err != nil {
		return err
	}
	listed, err := f.run(ctx, "volumes", "list", "--json")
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
	var snapshotted []string
	for _, v := range volumes {
		if v.AutoBackup {
			snapshotted = append(snapshotted, v.ID)
		}
	}
	_, _ = fmt.Fprintf(out, "storage: bucket versioning %q; %d volumes, scheduled snapshots on %q\n", s.Versioning,
		len(volumes), snapshotted)
	if s.Versioning != "" || len(snapshotted) > 0 {
		return errors.New("the bucket keeps versions or a volume has scheduled snapshots: an older copy would bring " +
			"back deleted accounts")
	}
	return nil
}

// panicked stands in for a Connect service whose call panics with a value naming a secret, as content would.
type panicked struct{}

// open admits every call, as session.Gate admits SignIn: the forced panic is the subject here, and who may call is
// session's tests'.
func open(ctx context.Context, _ connect.Spec, _ connect.Peer, _ http.Header) (context.Context, error) {
	return ctx, nil
}

func (panicked) GetState(context.Context, apiv1server.GetStateRequest) (*apiv1.GetStateResponse, error) {
	panic(errors.New("drill-secret-0c1b"))
}

// report serves a Connect call that panics as the server serves one, with a secret in the panic's value and the
// call's Authorization header, reporting to the Sentry project fly.toml names as environment's drill, and prints
// whether Sentry took the reports. What an event holds is server/sentry's tests'; this shows Sentry takes the
// envelope.
func report(ctx context.Context, a app, out io.Writer) error {
	reports, err := config.ParseDSN(a.Env["SENTRY_DSN"])
	if err != nil {
		return fmt.Errorf("SENTRY_DSN in fly.toml: %w", err)
	}
	reports.Environment = drillEnvironment(a)
	var log lines
	client := sentry.New(reports, &http.Client{}, logging.New(&log))
	logger := logging.NewReporting(&log, client)
	mux := api.NewMux(logger, open)
	api.Mount(mux, apiv1server.NewStateServiceHandler, apiv1server.StateServer(panicked{}))
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	srv := api.NewServer(mux, logger)
	go func() { _ = srv.Serve(listener) }()
	authorized := connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("Authorization", "Bearer drill-secret-0c1b")
			return next(ctx, req)
		}
	}))
	_, callErr := apiv1connect.NewStateServiceClient(http.DefaultClient, "http://"+listener.Addr().String(), authorized).
		GetState(ctx, &apiv1.GetStateRequest{})
	closing, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	err = errors.Join(srv.Shutdown(closing), client.Close(closing))
	if connect.CodeOf(callErr) != connect.CodeInternal {
		err = errors.Join(err, fmt.Errorf("the panicking call answered %v, want Internal", callErr))
	}
	if line := log.find(notSent); line != "" {
		err = errors.Join(err, fmt.Errorf("the report was not sent to Sentry: %s", line))
	}
	if line := log.find(`"msg":"panic"`); line == "" {
		err = errors.Join(err, errors.New("the panic was not logged"))
	}
	if err == nil {
		_, _ = fmt.Fprintf(out, "forced a panic in a Connect call: Sentry took its reports, environment %s\n",
			reports.Environment)
	}
	return err
}

// drillEnvironment is the Sentry environment drill machines and the forced panic report as: fly.toml's, marked as a
// drill's.
func drillEnvironment(a app) string { return a.Env["SENTRY_ENVIRONMENT"] + "-drill" }
