package llm

import (
	"time"
)

const (
	// InstantLayout is the canonical UTC instant with milliseconds that a call's send times and calendar entries are
	// written in, as instantPattern matches it.
	InstantLayout = "2006-01-02T15:04:05.000Z"
	// InstantUnit is InstantLayout's precision: an instant it writes is a whole number of them.
	InstantUnit = time.Millisecond
)
