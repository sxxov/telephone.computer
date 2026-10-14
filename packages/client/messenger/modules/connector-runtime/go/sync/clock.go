package sync

import (
	"context"
	"time"
)

// Clock is the time the service plans and retries by; tests inject one.
type Clock interface {
	Now() time.Time
	After(d time.Duration) <-chan time.Time
}

type systemClock struct{}

func (systemClock) Now() time.Time                         { return time.Now() }
func (systemClock) After(d time.Duration) <-chan time.Time { return time.After(d) }

// SystemClock is the device's own clock.
var SystemClock Clock = systemClock{}

// wait returns after d, or with ctx's error when it ends first.
func wait(ctx context.Context, clock Clock, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-clock.After(d):
		return nil
	}
}

// Fields are a log line's allowlisted fields: ids, kinds, codes, counts and
// durations, never message content.
type Fields map[string]any

// Logger receives the service's boundary outcomes.
type Logger func(event string, fields Fields)

func discardLog(string, Fields) {}
