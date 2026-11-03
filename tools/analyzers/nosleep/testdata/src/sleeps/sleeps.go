package sleeps

import "time"

// Backoff is production code: the rule is only for tests.
func Backoff() { time.Sleep(time.Millisecond) }
