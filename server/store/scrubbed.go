package store

import (
	"errors"
)

// ErrNotScrubbed is why a delete answers Unavailable when the WAL of the file it deleted from, a tenant file or
// control.db, which can hold the deleted rows' earlier frames until it is truncated, was not: the change stands, and a
// retry truncates it again.
var ErrNotScrubbed = errors.New("the server could not yet clear this change from its disk, and the change stands: " +
	"call again")

// NotScrubbed is the log message of a tenant file or control.db whose WAL a delete did not truncate, logged at Error
// with the error's class alone.
const NotScrubbed = "a deleted row's WAL was not truncated"
