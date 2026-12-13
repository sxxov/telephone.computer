package chats

import (
	"errors"
)

// ErrNotRemembered is why a Remember whose run made nothing, because the model's spend limit stopped it or another
// failure did, answers Unavailable.
var ErrNotRemembered = errors.New("the server could not make the memory now: call again after Retry-After")
