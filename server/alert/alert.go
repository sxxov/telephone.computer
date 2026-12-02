// Package alert raises the alerts RFC §7.10 lists beyond Fly's health check, the external uptime check and Sentry's
// own: the data volume's use, each replicated set's lag, and the deferred queue's age. Every Every it logs an Error
// line for each one past its limit, which server/sentry reports, one per sentry.Every of each; a condition that lasts
// goes on logging, so the log shows when it ended. It reads no database: the deferred queue's age is what the ticker's
// query, made at least once per deferred.Interval, last read. A control.db pass slower than its interval is the
// replica's own Error line, as is every failure.
package alert

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"golang.org/x/sys/unix"

	"telephone.computer/server/deferred"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	"telephone.computer/shared/logging"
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
	// tenantsPass is how long a pass of the tenant files takes at most, rounded up: a pass copying 5,000 files took up
	// to 89 s.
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

// Run checks every Every, the first time an Every after it starts, until ctx ends: the use of the volume that holds
// the data directory dir, how far copies has replicated each set, and the age of ticker's queue as of its last tick. A
// set not yet replicated lags from Run's start.
func Run(ctx context.Context, dir string, copies *replica.Replica, ticker *deferred.Ticker, logger *slog.Logger) {
	start := time.Now()
	every := time.NewTicker(Every)
	defer every.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-every.C:
			now := time.Now()
			percent, err := MeasureDisk(dir)
			check(now, start, percent, err, copies.ReadStatus(), ticker.MeasureAge(now), logger)
		}
	}
}

// check logs each alert past its limit at now, for a Run that started at start, from what it read: the data volume's
// use in whole percent, or diskErr when it could not be read; status, how far each set is replicated; and age, the
// deferred queue's.
func check(now, start time.Time, percent int, diskErr error, status replica.Status, age time.Duration,
	logger *slog.Logger,
) {
	if diskErr != nil {
		logger.Error("data volume use unreadable", logging.Attr.LogErr(diskErr))
	} else if percent > DiskPercent {
		logger.Error(DiskFull, logging.Attr.LogPercent(percent))
	}
	for name, p := range status.Passes {
		limit := TenantsLag
		if name == store.ControlFile {
			limit = ControlLag
		}
		since := p.Through
		if since.IsZero() {
			since = start
		}
		if lag := now.Sub(since); lag > limit {
			logger.Error(Lags, logging.Attr.LogSet(name), logging.Attr.LogAge(lag))
		}
	}
	if age > DeferredAge {
		logger.Error(Late, logging.Attr.LogAge(age))
	}
}

// MeasureDisk returns the share in use of the file system that holds dir, in whole percent rounded up, as df counts it:
// of the blocks a process that is not root may use. A file system that reports no blocks, as a tmpfs with no size limit
// does, is an error, never 0%.
func MeasureDisk(dir string) (int, error) {
	var st unix.Statfs_t
	if err := unix.Statfs(dir, &st); err != nil {
		return 0, err
	}
	return use(&st)
}

// use is the share of st's blocks in use, as MeasureDisk counts it.
func use(st *unix.Statfs_t) (int, error) {
	used := st.Blocks - st.Bfree
	total := used + st.Bavail
	if total == 0 {
		return 0, errors.New("the file system reports no blocks")
	}
	return int((used*100 + total - 1) / total), nil
}
