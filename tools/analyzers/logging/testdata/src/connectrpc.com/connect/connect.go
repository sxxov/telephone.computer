// Package connect is a stub of connectrpc.com/connect v1.21.1: a call's Spec, as a request gives it.
package connect

type StreamType uint8

type IdempotencyLevel int

type Spec struct {
	StreamType       StreamType
	Schema           any
	Procedure        string
	IsClient         bool
	IdempotencyLevel IdempotencyLevel
}

type AnyRequest interface {
	Spec() Spec
}

// Request is a unary request, whose Spec it keeps in an unexported field.
type Request[T any] struct {
	Msg  *T
	spec Spec
}

func (r *Request[T]) Spec() Spec { return r.spec }
