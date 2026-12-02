package lifecycle

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"
)

func TestForegroundLoopHonoursTheStopDeadlineWhileAWorkerExits(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var loop foregroundLoop
		started, release := make(chan struct{}), make(chan struct{})
		loop.start(t.Context(), func(ctx context.Context) {
			close(started)
			<-ctx.Done()
			<-release
		})
		<-started
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		loop.stop(ctx)
		if !errors.Is(ctx.Err(), context.DeadlineExceeded) {
			t.Error("stop returned before the worker exited or the deadline elapsed")
		}

		restarted := make(chan struct{})
		loop.start(t.Context(), func(context.Context) { close(restarted) })
		synctest.Wait()
		select {
		case <-restarted:
			t.Error("the second worker started before the first exited")
		default:
		}
		close(release)
		<-restarted
		loop.stop(context.Background())
	})
}
