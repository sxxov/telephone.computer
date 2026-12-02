package api

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"connectrpc.com/connect"
)

type Note struct{ Text string }

// Logging reads only the call's metadata and hands the request and response on.
func Logging(log *slog.Logger) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			start := time.Now()
			res, err := next(ctx, req)
			if res != nil {
				log.Info("call", "procedure", req.Spec().Procedure, "peer", req.Peer().Addr,
					"agent", req.Header().Get("User-Agent"), "trailer", res.Trailer().Get("x"), "took", time.Since(start))
			}
			return res, err
		}
	}
}

// Passing hands the call straight on.
func Passing(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		return next(ctx, req)
	}
}

// LoggingTheMessage reads the request and response.
func LoggingTheMessage(log *slog.Logger) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			log.Info("call", "request", req.Any()) // want `AnyRequest.Any reads the message`
			res, err := next(ctx, req)
			if err == nil {
				log.Info("done", "response", res.Any()) // want `AnyResponse.Any reads the message`
			}
			return res, err
		}
	}
}

// Printing hands the request to fmt and slog, which print it, and to a slot of any type.
func Printing(log *slog.Logger) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			fmt.Println(req)                           // want `hands a connect.AnyRequest where any value goes`
			log.Info("call", slog.Any("request", req)) // want `hands a connect.AnyRequest where any value goes`
			_ = fmt.Errorf("call %v failed", req)      // want `hands a connect.AnyRequest where any value goes`
			var kept any = req                         // want `hands a connect.AnyRequest where any value goes`
			held := any(req)                           // want `hands a connect.AnyRequest where any value goes`
			all := append([]connect.AnyRequest(nil), req)
			fmt.Println(all[0]) // want `hands a connect.AnyRequest where any value goes`
			fmt.Println(all)    // want `hands a \[\]connect.AnyRequest where any value goes`
			_, _ = kept, held
			return next(ctx, req)
		}
	}
}

// Asserting reads the typed request behind the interface.
func Asserting(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		if typed, ok := req.(*connect.Request[Note]); ok { // want `hands a connect.AnyRequest where any value goes`
			_ = typed.Msg.Text
		}
		read := req.Any // want `AnyRequest.Any reads the message`
		_ = read
		return next(ctx, req)
	}
}

// record keeps a request; it carries the message, so it is held like the request.
type record struct {
	req connect.AnyRequest
}

func keep(req connect.AnyRequest) record { return record{req: req} }

func (r record) procedure() string { return r.req.Spec().Procedure }

func (r record) String() string { return fmt.Sprint(r.req) } // want `hands a connect.AnyRequest where any value goes`

func (r record) dump() { slog.Info("record", "r", r) } // want `hands a record where any value goes`

// generic takes any value, so a request passed to it is not kept as one.
func generic[T any](value T) string { return fmt.Sprint(value) }

func Generic(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
		_ = generic(req)                     // want `hands a connect.AnyRequest where any value goes`
		_ = generic[connect.AnyRequest](req) // want `hands a connect.AnyRequest where any value goes`
		_ = keep(req).procedure()
		return next(ctx, req)
	}
}

// counting wraps a handler's stream, embedding its conn.
type counting struct {
	connect.StreamingHandlerConn
	procedure string
}

func Counting(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) error {
		wrapped := &counting{StreamingHandlerConn: conn, procedure: conn.Spec().Procedure}
		_ = wrapped.RequestHeader().Get("x")
		_ = wrapped.StreamingHandlerConn.ResponseTrailer()
		return next(ctx, wrapped)
	}
}

// Receive is handed each message the stream receives.
func (c *counting) Receive(msg any) error { // want `Receive overrides StreamingHandlerConn.Receive`
	err := c.StreamingHandlerConn.Receive(msg) // want `StreamingHandlerConn.Receive reads the message`
	slog.Info("received", "message", msg)
	return err
}

// Sending writes a message into the stream it intercepts.
func Sending(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) error {
		_ = conn.Send(&Note{}) // want `StreamingHandlerConn.Send reads the message`
		return next(ctx, conn)
	}
}

// Handler reads its typed request's message, as a handler must.
func Handler(_ context.Context, req *connect.Request[Note]) (*connect.Response[Note], error) {
	slog.Info("handled", "procedure", req.Spec().Procedure)
	return connect.NewResponse(&Note{Text: req.Msg.Text}), nil
}
