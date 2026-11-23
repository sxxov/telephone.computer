package chats

import (
	"errors"
)

// ErrNotScrubbed is why a delete answers Unavailable when the tenant file's WAL, which can hold the deleted rows'
// earlier frames until it is truncated, was not: the change stands, and a retry truncates it again.
var ErrNotScrubbed = errors.New("the server could not yet clear this change from its disk, and the change stands: " +
	"call again")

// ErrNotRemembered is why a Remember whose run made nothing, because the model's spend limit stopped it or another
// failure did, answers Unavailable.
var ErrNotRemembered = errors.New("the server could not make the memory now: call again after Retry-After")
