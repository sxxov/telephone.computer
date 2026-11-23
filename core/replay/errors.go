package replay

import (
	"errors"
	"fmt"
)

// A line that does not decode is refused by the stage that refused it, never
// by what it holds: the decoders' own errors quote the line (a JSON
// character, a key, a type's name, a time's or a number's text), and a
// recording is read where its content must not travel.
var (
	errNotJSON  = errors.New("not one JSON value")
	errNotLine  = errors.New("not a line of the format")
	errVersion  = fmt.Errorf("not format version %d", RecordingVersion)
	errUnlisted = errors.New("a type the format does not list")
)
