// Package alert raises the alerts RFC §7.10 lists beyond Fly's health check, the external uptime check and Sentry's
// own: the data volume's use, each replicated set's lag, and the deferred queue's age. At each Every it logs an Error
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
	Every = time.Minute
	// DiskPercentMax leaves room for the snapshots a pass writes before it uploads them (server/replica).
	DiskPercentMax = 80
	ControlLagMax  = 6 * replica.ControlEvery
	// TenantsLagMax keeps a copy as old as replica.TenantsEvery, with two of the longest passes after it, on time.
	TenantsLagMax = replica.TenantsEvery + 2*tenantsPassMax
	// tenantsPassMax is rounded up from the slowest pass measured: 89 s, copying 5,000 files.
	tenantsPassMax = 2 * time.Minute
	// DeferredAgeMax is the longest backoff, so only work that has failed through every retry fires it.
	DeferredAgeMax = deferred.BackoffMax
)

// The alerts' messages, which the restore drill finds in the log.
const (
	DiskFull = "data volume nearly full"
	Lags     = "replication lags"
	Late     = "deferred work is late"
)

// Run first checks an Every after it starts, so a set not yet replicated lags from Run's start, not from boot. dir is
// the data directory.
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
			logAlerts(now, start, percent, err, copies.ReadStatus(), ticker.MeasureAge(now), logger)
		}
	}
}

// logAlerts takes what Run read as arguments, so a test can drive every limit without a volume, a bucket or a queue.
func logAlerts(now, start time.Time, percent int, diskErr error, status replica.Status, age time.Duration,
	logger *slog.Logger,
) {
	if diskErr != nil {
		logger.Error("data volume use unreadable", logging.Attr.LogErr(diskErr))
	} else if percent > DiskPercentMax {
		logger.Error(DiskFull, logging.Attr.LogPercent(percent))
	}
	for name, p := range status.Passes {
		limit := TenantsLagMax
		if name == store.ControlFile {
			limit = ControlLagMax
		}
		since := p.Through
		if since.IsZero() {
			since = start
		}
		if lag := now.Sub(since); lag > limit {
			logger.Error(Lags, logging.Attr.LogSet(name), logging.Attr.LogAge(lag))
		}
	}
	if age > DeferredAgeMax {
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
	return measureBlocks(&st)
}

func measureBlocks(st *unix.Statfs_t) (int, error) {
	used := st.Blocks - st.Bfree
	total := used + st.Bavail
	if total == 0 {
		return 0, errors.New("the file system reports no blocks")
	}
	return int((used*100 + total - 1) / total), nil
}
