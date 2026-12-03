package backoff

import (
	"strconv"
	"testing"
	"time"
)

// The wait doubles with each failure from the first wait, and stays at its most once it gets there, however many
// failures follow. Each case is a count of failures in a row.
func TestTheWaitDoublesWithEachFailureUpToItsMost(t *testing.T) {
	t.Parallel()
	first, most := 5*time.Second, time.Hour
	for n, want := range map[int64]time.Duration{
		0: first, 1: first, 2: 2 * first, 10: 512 * first, 11: most, 1 << 40: most,
	} {
		t.Run(strconv.FormatInt(n, 10), func(t *testing.T) {
			t.Parallel()
			if got := DeriveDoubling(first, most, n); got != want {
				t.Errorf("DeriveDoubling(%v, %v, %d) = %v, want %v", first, most, n, got, want)
			}
		})
	}
}
