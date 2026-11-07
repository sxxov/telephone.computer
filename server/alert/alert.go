// Package alert raises the alerts RFC §7.10 lists beyond Fly's health check, the external uptime check and Sentry's
// own: the data volume's use, each replicated set's lag, and the deferred queue's age. Every Every it logs an Error line
// for each one past its limit, which server/sentry reports, one per sentry.Every of each; a condition that lasts goes on
// logging, so the log shows when it ended. It reads no database: the deferred queue's age is what the ticker's one
// query per deferred.Interval last read. A control.db pass slower than its interval is the replica's own Error line, as
// is every failure.
package alert

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"golang.org/x/sys/unix"

	"telephone.computer/server/deferred"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
)

const (
	// Every is how often Run checks.
	Every = time.Minute
	// DiskPercent is the share of the data volume in use past which the disk alert fires, leaving room for the
	// snapshots a pass writes before it uploads them (server/replica).
	DiskPercent = 80
	// ControlLag is how far control.db's copy may fall behind: six passes of replica.ControlEvery.
	ControlLag = 6 * replica.ControlEvery
	// TenantsLag is how far the tenant files' copy may fall behind: a copy as old as replica.TenantsEvery and two
	// tenantsPass long passes is still on time.
	TenantsLag = replica.TenantsEvery + 2*tenantsPass
	// tenantsPass is how long a pass of the tenant files takes at most, rounded up: V1-12's drill measured up to 89 s,
	// copying 5,000 files.
	tenantsPass = 2 * time.Minute
	// DeferredAge is how late the deferred queue may run: the longest backoff, so work that has failed through every
	// retry fires it.
	DeferredAge = deferred.BackoffMax
)

// The alerts' messages, which the restore drill finds in the log.
const (
	DiskFull = "data volume nearly full"
	Lags     = "replication lags"
	Late     = "deferred work is late"
)

// Watched is what Run watches.
type Watched struct {
	// Disk is the share of the data volume in use, in whole percent: Disk(dir) on the server.
	Disk func() (int, error)
	// Replica is how far each set is replicated: (*replica.Replica).Status.
	Replica func() replica.Status
	// Deferred is the deferred queue's age: (*deferred.Ticker).Age.
	Deferred func(now time.Time) time.Duration
}

// Run checks w every Every, the first time an Every after it starts, until ctx ends. A set not yet replicated lags
// from Run's start.
func Run(ctx context.Context, w Watched, logger *slog.Logger) {
	start := time.Now()
	ticker := time.NewTicker(Every)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			check(time.Now(), start, w, logger)
		}
	}
}

func check(now, start time.Time, w Watched, logger *slog.Logger) {
	if percent, err := w.Disk(); err != nil {
		logger.Error("data volume use unreadable", logging.Attr.Err(err))
	} else if percent > DiskPercent {
		logger.Error(DiskFull, logging.Attr.Percent(percent))
	}
	for name, p := range w.Replica().Passes {
		limit := TenantsLag
		if name == store.ControlName {
			limit = ControlLag
		}
		since := p.Through
		if since.IsZero() {
			since = start
		}
		if lag := now.Sub(since); lag > limit {
			logger.Error(Lags, logging.Attr.Set(logging.Name(name)), logging.Attr.Age(lag))
		}
	}
	if age := w.Deferred(now); age > DeferredAge {
		logger.Error(Late, logging.Attr.Age(age))
	}
}

// Disk returns the share in use of the file system that holds dir, in whole percent rounded up, as df counts it: of
// the blocks a process that is not root may use. A file system that reports no blocks, as a tmpfs with no size limit
// does, is an error, never 0%.
func Disk(dir string) func() (int, error) {
	return func() (int, error) {
		var st unix.Statfs_t
		if err := unix.Statfs(dir, &st); err != nil {
			return 0, err
		}
		return use(&st)
	}
}

// use is the share of st's blocks in use, as Disk counts it.
func use(st *unix.Statfs_t) (int, error) {
	used := st.Blocks - st.Bfree
	total := used + st.Bavail
	if total == 0 {
		return 0, errors.New("the file system reports no blocks")
	}
	return int((used*100 + total - 1) / total), nil
}
