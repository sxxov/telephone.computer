package values

import "time"

// A number of two digits or more, a duration as Go writes one, a duration in a unit that measures it whole, a named
// constant's value and a quoted string, restated from the code a comment documents, are each reported at the name;
// a single digit, a reason, a number of another declaration, a version, a citation and a function's body are not.

// The rise lasts 300 milliseconds.
const riseMS = 300 // want `restates \d+, which the code says`

// Polls every 30s.
const poll = 30 * time.Second // want `restates \d+s, which`

// Waits two minutes, 120 seconds.
const wait = 2 * time.Minute // want `restates \d+, which`

const page = 50

// A screen's worth of rows, 50 of them.
var rows = page // want `restates \d+, which`

// The label reads "Send".
const send = "Send" // want `restates .Send., which`

const (
	scale = 1.5 /* a scale of 1.5 */ // want `restates \d.\d, which`
	// Long enough to follow with the eye, short enough not to hold up a send.
	fall = 250
	// Three tries, 3 at most.
	tries = 3
	// Allowed: 20, and the format's version 1.2.3, and C12.
	other, minor, twelve = 21, 1.2, 12
)

// About 10,000 rows.
const pageRows = 10

// Ten thousand: 10,000.
const tenThousand = 10000 // want `restates [\d,]+, which`

// waitRise waits 300 ms.
func waitRise() { time.Sleep(300 * time.Millisecond) }

// 17 digits for a double.
var digits = func() int { return 17 }
