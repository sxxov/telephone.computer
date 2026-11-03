// Package connect stubs the parts of connectrpc.com/connect that serve calls and set codecs.
package connect

import (
	"context"
	"net/http"
)

type Codec interface {
	Name() string
	Marshal(any) ([]byte, error)
	Unmarshal([]byte, any) error
}

type HandlerOption interface{ applyToHandler() }

type ClientOption interface{ applyToClient() }

type Option interface {
	ClientOption
	HandlerOption
}

type option struct{}

func (option) applyToHandler() {}
func (option) applyToClient()  {}

func WithCodec(Codec) Option { return option{} }

func WithProtoJSON() ClientOption { return option{} }

type Request[T any] struct{ Msg *T }

type Response[T any] struct{ Msg *T }

type Handler struct{}

func (*Handler) ServeHTTP(http.ResponseWriter, *http.Request) {}

func NewUnaryHandler[Req, Res any](
	string, func(context.Context, *Request[Req]) (*Response[Res], error), ...HandlerOption,
) *Handler {
	return &Handler{}
}

func NewUnaryHandlerSimple[Req, Res any](string, func(context.Context, *Req) (*Res, error), ...HandlerOption) *Handler {
	return &Handler{}
}

type ErrorWriter struct{}

func NewErrorWriter(...HandlerOption) *ErrorWriter { return &ErrorWriter{} }
