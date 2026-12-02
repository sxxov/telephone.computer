package client

import (
	"context"
	"log/slog"

	"connectrpc.com/connect"
)

// tracing wraps the core's stream to the server.
type tracing struct {
	connect.StreamingClientConn
}

// CloseRequest reads only metadata.
func (t tracing) CloseRequest() error {
	slog.Info("closed", "procedure", t.Spec().Procedure, "agent", t.RequestHeader().Get("User-Agent"))
	return t.StreamingClientConn.CloseRequest()
}

func Tracing(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return func(ctx context.Context, spec connect.Spec) connect.StreamingClientConn {
		conn := next(ctx, spec)
		if conn == nil {
			return nil
		}
		return tracing{conn}
	}
}

// Send is handed each message the core sends to the server.
func (t tracing) Send(msg any) error { // want `Send overrides StreamingClientConn.Send`
	slog.Info("sent", "message", msg)
	return t.StreamingClientConn.Send(msg) // want `StreamingClientConn.Send reads the message`
}

// Receiving reads the server's reply through a stream it opened itself.
func Receiving(ctx context.Context, next connect.StreamingClientFunc, spec connect.Spec, reply any) error {
	var conn connect.StreamingClientConn = next(ctx, spec)
	defer conn.CloseResponse()
	return conn.Receive(reply) // want `StreamingClientConn.Receive reads the message`
}
