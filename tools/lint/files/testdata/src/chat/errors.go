package chat

import "errors"

// Go spells an error value Err, which errors.go reads as error.
var ErrClosed = errors.New("chat: closed")

var Closed = errors.New("chat: closed") // want `Closed does not carry "errors" of errors.go`
