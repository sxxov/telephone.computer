// Package scheduler runs deferred work in a test as the server runs it, with only the kinds a case schedules.
package scheduler

import (
	"context"
	"fmt"
	"log/slog"
	"maps"
	"testing"

	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/shared/database"
)

// MakeTicker makes deferred.New's Ticker over control that runs each kind in handlers with its handler and refuses
// every other kind with an error naming it, so a case that runs work it did not expect sees that work fail and stay
// queued. It fails t if New does.
func MakeTicker(t testing.TB, control *database.File, handlers map[serverv1.DeferredKind]deferred.Handler,
	logger *slog.Logger,
) *deferred.Ticker {
	t.Helper()
	all := map[serverv1.DeferredKind]deferred.Handler{}
	for kind := range deferred.ListKinds() {
		all[kind] = func(context.Context, string, []byte) error {
			return fmt.Errorf("scheduler: the case gave no handler for %s", kind)
		}
	}
	maps.Copy(all, handlers)
	ticker, err := deferred.New(control, all, logger)
	if err != nil {
		t.Fatal(err)
	}
	return ticker
}
