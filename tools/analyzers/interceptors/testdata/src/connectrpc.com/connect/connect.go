// Package connect is a stub of connectrpc.com/connect v1.21.1: the interceptor types with their methods, and enough of
// a typed request and response to write a handler.
package connect

import (
	"context"
	"net/http"
)

type Spec struct{ Procedure string }

type Peer struct{ Addr string }

type AnyRequest interface {
	Any() any
	Spec() Spec
	Peer() Peer
	Header() http.Header
	HTTPMethod() string
}

type AnyResponse interface {
	Any() any
	Header() http.Header
	Trailer() http.Header
}

type StreamingHandlerConn interface {
	Spec() Spec
	Peer() Peer
	Receive(any) error
	RequestHeader() http.Header
	Send(any) error
	ResponseHeader() http.Header
	ResponseTrailer() http.Header
}

type StreamingClientConn interface {
	Spec() Spec
	Peer() Peer
	Send(any) error
	RequestHeader() http.Header
	CloseRequest() error
	Receive(any) error
	ResponseHeader() http.Header
	ResponseTrailer() http.Header
	CloseResponse() error
}

type Request[T any] struct{ Msg *T }

func (r *Request[T]) Any() any            { return r.Msg }
func (r *Request[T]) Spec() Spec          { return Spec{} }
func (r *Request[T]) Peer() Peer          { return Peer{} }
func (r *Request[T]) Header() http.Header { return nil }
func (r *Request[T]) HTTPMethod() string  { return "" }

type Response[T any] struct{ Msg *T }

func NewResponse[T any](msg *T) *Response[T] { return &Response[T]{Msg: msg} }

func (r *Response[T]) Any() any             { return r.Msg }
func (r *Response[T]) Header() http.Header  { return nil }
func (r *Response[T]) Trailer() http.Header { return nil }

type UnaryFunc func(context.Context, AnyRequest) (AnyResponse, error)

type StreamingClientFunc func(context.Context, Spec) StreamingClientConn

type StreamingHandlerFunc func(context.Context, StreamingHandlerConn) error

type UnaryInterceptorFunc func(UnaryFunc) UnaryFunc
