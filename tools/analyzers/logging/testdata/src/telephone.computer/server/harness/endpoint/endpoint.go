// Package endpoint is one of the tests' shared helpers (scope.Harness): it may build the Spec a test's call carries,
// but its log lines keep the rules product code keeps.
package endpoint

import (
	"context"
	"log/slog"

	"connectrpc.com/connect"
)

// Admitted hands gate the Spec a call to procedure would carry.
func Admitted(ctx context.Context, gate func(context.Context, connect.Spec) error, procedure string) error {
	return gate(ctx, connect.Spec{Procedure: procedure})
}

// Logs logs what a test chose, as product code does.
func Logs(logger *slog.Logger, procedure string) {
	logger.Info("admitted")
	logger.Info(procedure) // want `the message Info logs is no constant`
}
