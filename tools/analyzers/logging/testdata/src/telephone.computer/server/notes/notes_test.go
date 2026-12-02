package notes

import (
	"log/slog"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/shared/logging"
)

// A test may log what it likes, and call a gate with a Spec of its own.
func TestNotes(t *testing.T) {
	logger := slog.New(slog.DiscardHandler)
	logger.Info(t.Name(), logging.Attr.LogKind(logging.Name(t.Name())))
	_ = connect.Spec{Procedure: "/api.v1.StateService/GetState"}
}
