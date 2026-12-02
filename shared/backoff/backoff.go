// Package backoff is the one capped doubling of the wait between attempts at work that keeps failing: the server's
// deferred work and the core's memory window uploads both wait by it.
package backoff

import "time"

// DeriveDoubling returns the wait after the nth failure in a row, counting from 1: first, doubled with each failure
// after, and never more than most. It stops doubling once it reaches most, so no count of failures overflows it, and a
// count under 1 waits first.
func DeriveDoubling(first, most time.Duration, n int64) time.Duration {
	wait := first
	for i := int64(1); i < n && wait < most; i++ {
		wait *= 2
	}
	return min(wait, most)
}
