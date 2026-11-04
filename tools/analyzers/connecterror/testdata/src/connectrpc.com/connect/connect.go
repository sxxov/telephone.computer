// Package connect stubs connectrpc.com/connect's errors.
package connect

import "net/http"

type Code uint32

const (
	CodeUnauthenticated Code = 16
	CodeUnavailable     Code = 14
)

type Error struct{ meta http.Header }

func (e *Error) Error() string { return "connect error" }

func (e *Error) Meta() http.Header { return e.meta }

func NewError(Code, error) *Error { return &Error{} }

func NewWireError(Code, error) *Error { return &Error{} }

func NewNotModifiedError(http.Header) *Error { return &Error{} }

func CodeOf(error) Code { return 0 }
