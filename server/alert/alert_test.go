package alert_test

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"golang.org/x/sys/unix"

	"telephone.computer/server/alert"
	"telephone.computer/server/config"
	"telephone.computer/server/harness/scheduler"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// state is what a case's check finds, an Every after Run starts: the disk's use or the error reading it, how long
// before Run's start each set was replicated through (nil: never), and the deferred queue's age.
type state struct {
	disk             int
	diskErr          error
	control, tenants *time.Duration
	deferred         time.Duration
}

func wrapDuration(d time.Duration) *time.Duration { return &d }

// Each alert fires once it is past its limit and not at it, from what the first check, an Every after Run starts,
// finds: the volume's use over DiskPercentMax, a set's copy older than its lag (control.db's ControlLagMax, the
// tenant files' TenantsLagMax, a set never replicated counting from Run's start), the queue older than DeferredAgeMax.
func TestEachAlertFiresPastItsLimit(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		state state
		log   []string // the lines the check logs; none when it logs nothing
	}{
		"every one at its limit": {state: state{
			disk: alert.DiskPercentMax, control: wrapDuration(alert.ControlLagMax - alert.Every),
			tenants: wrapDuration(alert.TenantsLagMax - alert.Every), deferred: alert.DeferredAgeMax,
		}},
		"never replicated, an Every after the start": {state: state{}},
		"every one past its limit": {
			state: state{
				disk: alert.DiskPercentMax + 1, control: wrapDuration(alert.ControlLagMax - alert.Every + time.Second),
				tenants:  wrapDuration(alert.TenantsLagMax - alert.Every + time.Second),
				deferred: alert.DeferredAgeMax + time.Second,
			},
			log: []string{
				sink.FormatLine(slog.LevelError, alert.DiskFull) + fmt.Sprintf(`,"percent":%d}`, alert.DiskPercentMax+1),
				sink.FormatLine(slog.LevelError, alert.Lags) + fmt.Sprintf(`,"set":%q,"age_s":%d}`, store.ControlFile,
					(alert.ControlLagMax+time.Second)/time.Second),
				sink.FormatLine(slog.LevelError, alert.Lags) + fmt.Sprintf(`,"set":%q,"age_s":%d}`, replica.TenantsSet,
					(alert.TenantsLagMax+time.Second)/time.Second),
				sink.FormatLine(slog.LevelError, alert.Late) + fmt.Sprintf(`,"age_s":%d}`,
					(alert.DeferredAgeMax+time.Second)/time.Second),
			},
		},
		"a disk that cannot be read": {
			state: state{diskErr: errors.New("statfs /data: input/output error")},
			log: []string{sink.FormatLine(slog.LevelError, "data volume use unreadable") +
				`,"err":"statfs /data: input/output error"}`},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			log := sink.New(t)
			start := time.Date(2026, 11, 8, 9, 0, 0, 0, time.UTC)
			through := func(offset *time.Duration) time.Time {
				if offset == nil {
					return time.Time{}
				}
				return start.Add(-*offset)
			}
			status := replica.Status{Passes: map[logging.Name]replica.StatusPass{
				store.ControlFile:  {Through: through(tc.state.control)},
				replica.TenantsSet: {Through: through(tc.state.tenants)},
			}}
			alert.LogAlerts(start.Add(alert.Every), start, tc.state.disk, tc.state.diskErr, status, tc.state.deferred,
				logging.New(log))
			if len(tc.log) == 0 {
				if out := log.String(); out != "" {
					t.Errorf("logged %s, want nothing", out)
				}
				return
			}
			sink.Clean(t, log, tc.log[0], tc.log[1:]...)
		})
	}
}

// control is control.db as the server opens it, which the deferred ticker reads its queue from.
var control = templates.New(store.OpenControl)

// Run first checks an Every after it starts, and then every Every. A set the replica has never copied lags from Run's
// start, however long before it the replica was made: control.db's copy, never made, lags first at the first check
// past ControlLagMax, by as long as Run has run. The data directory is not there, so every check logs that the volume's
// use is unreadable, and the log holds nothing else but the lag.
func TestRunChecksEveryEveryFromItsStart(t *testing.T) {
	t.Parallel()
	past := alert.ControlLagMax/alert.Every + 1 // the first check past control.db's lag
	lags := fmt.Sprintf(`"msg":%q,"set":%q`, alert.Lags, store.ControlFile)
	for name, tc := range map[string]struct {
		run    time.Duration // how long Run has run
		checks int
		lag    string // the lag line the log holds; empty: none
	}{
		"one Every less 1 ns": {run: alert.Every - time.Nanosecond},
		"one Every":           {run: alert.Every, checks: 1},
		"the first check past ControlLagMax": {
			run: past * alert.Every, checks: int(past),
			lag: fmt.Sprintf(`%s,"age_s":%d}`, lags, past*alert.Every/time.Second),
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				logger := logging.New(log)
				dir := filepath.Join(t.TempDir(), "unmounted")
				copies := replica.New(config.Replica{Dir: t.TempDir()}, dir, logger)
				ticker := scheduler.MakeTicker(t, control.Open(t), nil, logger)
				time.Sleep(time.Hour) // the replica was made an hour before Run starts
				ctx, cancel := context.WithCancel(t.Context())
				ran := make(chan struct{})
				go func() {
					defer close(ran)
					alert.Run(ctx, dir, copies, ticker, logger)
				}()
				time.Sleep(tc.run)
				synctest.Wait()
				out := log.String()
				lines, checks := strings.Count(out, "\n"), strings.Count(out, `"msg":"data volume use unreadable"`)
				lagged, wantLags := strings.Count(out, lags), 0
				if tc.lag != "" {
					wantLags = 1
				}
				if checks != tc.checks || lagged != wantLags || !strings.Contains(out, tc.lag) || lines != checks+lagged {
					t.Errorf("after %v, %d checks, %d lags and %d lines; want %d checks and the lag %q:\n%s", tc.run,
						checks, lagged, lines, tc.checks, tc.lag, out)
				}
				cancel()
				<-ran
			})
		})
	}
}

// MeasureDisk reads the use of the file system that holds a directory as a whole percent, and fails on a directory that
// does not exist and on a file system that reports no blocks, as a tmpfs with no size limit does.
func TestMeasureDiskReadsTheVolumesUse(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if percent, err := alert.MeasureDisk(dir); err != nil || percent < 0 || percent > 100 {
		t.Errorf("MeasureDisk(%s) = %d, %v; want a percent", dir, percent, err)
	}
	if _, err := alert.MeasureDisk(dir + "/missing"); err == nil {
		t.Error("MeasureDisk of a missing directory succeeded")
	}
	if percent, err := alert.MeasureBlocks(&unix.Statfs_t{}); err == nil {
		t.Errorf("a file system that reports no blocks is %d%% in use, want an error", percent)
	}
}
