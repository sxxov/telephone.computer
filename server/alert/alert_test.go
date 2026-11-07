package alert_test

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"golang.org/x/sys/unix"

	"telephone.computer/server/alert"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/shared/logtest"
)

// state is what a case's check finds, an Every after Run starts: the disk's use or the error reading it, how long
// before Run's start each set was replicated through (nil: never), and the deferred queue's age.
type state struct {
	disk             int
	diskErr          error
	control, tenants *time.Duration
	deferred         time.Duration
}

func ago(d time.Duration) *time.Duration { return &d }

// Each alert fires once it is past its limit and not at it, from what the first check, an Every after Run starts,
// finds: the volume's use over DiskPercent, a set's copy older than its lag (control.db's ControlLag, the tenant files'
// TenantsLag, a set never replicated counting from Run's start), the queue older than DeferredAge.
func TestEachAlertFiresPastItsLimit(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		state state
		log   []string // the lines the check logs; none when it logs nothing
	}{
		"every one at its limit": {state: state{
			disk: alert.DiskPercent, control: ago(alert.ControlLag - alert.Every),
			tenants: ago(alert.TenantsLag - alert.Every), deferred: alert.DeferredAge,
		}},
		"never replicated, an Every after the start": {state: state{}},
		"every one past its limit": {
			state: state{
				disk: alert.DiskPercent + 1, control: ago(alert.ControlLag - alert.Every + time.Second),
				tenants: ago(alert.TenantsLag - alert.Every + time.Second), deferred: alert.DeferredAge + time.Second,
			},
			log: []string{
				fmt.Sprintf(`"level":"ERROR","msg":%q,"percent":%d}`, alert.DiskFull, alert.DiskPercent+1),
				fmt.Sprintf(`"level":"ERROR","msg":%q,"set":%q,"age_s":%d}`, alert.Lags, store.ControlName,
					(alert.ControlLag+time.Second)/time.Second),
				fmt.Sprintf(`"level":"ERROR","msg":%q,"set":"tenant files","age_s":%d}`, alert.Lags,
					(alert.TenantsLag+time.Second)/time.Second),
				fmt.Sprintf(`"level":"ERROR","msg":%q,"age_s":%d}`, alert.Late, (alert.DeferredAge+time.Second)/time.Second),
			},
		},
		"a disk that cannot be read": {
			state: state{diskErr: errors.New("statfs /data: input/output error")},
			log:   []string{`"level":"ERROR","msg":"data volume use unreadable","err":"statfs /data: input/output error"}`},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := logtest.New(t)
				start := time.Now()
				through := func(offset *time.Duration) time.Time {
					if offset == nil {
						return time.Time{}
					}
					return start.Add(-*offset)
				}
				w := alert.Watched{
					Disk: func() (int, error) { return tc.state.disk, tc.state.diskErr },
					Replica: func() replica.Status {
						return replica.Status{Passes: map[string]replica.Pass{
							store.ControlName: {Through: through(tc.state.control)},
							"tenant files":    {Through: through(tc.state.tenants)},
						}}
					},
					Deferred: func(time.Time) time.Duration { return tc.state.deferred },
				}
				ctx, stop := context.WithCancel(t.Context())
				var running sync.WaitGroup
				running.Go(func() { alert.Run(ctx, w, logging.New(log)) })
				time.Sleep(alert.Every)
				synctest.Wait()
				stop()
				running.Wait()
				if len(tc.log) == 0 {
					if out := log.String(); out != "" {
						t.Errorf("logged %s, want nothing", out)
					}
					return
				}
				logtest.Clean(t, log, tc.log[0], tc.log[1:]...)
			})
		})
	}
}

// Disk reads the use of the file system that holds a directory as a whole percent, and fails on a directory that does
// not exist and on a file system that reports no blocks, as a tmpfs with no size limit does.
func TestDiskReadsTheVolumesUse(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if percent, err := alert.Disk(dir)(); err != nil || percent < 0 || percent > 100 {
		t.Errorf("Disk(%s) = %d, %v; want a percent", dir, percent, err)
	}
	if _, err := alert.Disk(dir + "/missing")(); err == nil {
		t.Error("Disk of a missing directory succeeded")
	}
	if percent, err := alert.Use(&unix.Statfs_t{}); err == nil {
		t.Errorf("a file system that reports no blocks is %d%% in use, want an error", percent)
	}
}
