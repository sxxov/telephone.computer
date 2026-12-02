package lifecycle

import "context"

// foregroundLoop tracks a worker and any cancellation still in flight. The lifecycle turn guards the handle.
type foregroundLoop struct {
	cancel context.CancelFunc
	done   <-chan struct{}
}

// start runs work with the caller's values. A start after a timed-out stop waits for the old worker to exit.
func (l *foregroundLoop) start(ctx context.Context, run func(context.Context)) {
	previous := l.done
	if l.cancel != nil {
		select {
		case <-previous:
		default:
			return
		}
	}
	ctx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	done := make(chan struct{})
	*l = foregroundLoop{cancel: cancel, done: done}
	go func() {
		defer close(done)
		defer cancel()
		if previous != nil {
			<-previous
		}
		if ctx.Err() == nil {
			run(ctx)
		}
	}()
}

// stop cancels the worker and waits until it exits or ctx ends. A later stop can still join it after a deadline.
func (l *foregroundLoop) stop(ctx context.Context) {
	if l.done == nil {
		return
	}
	if l.cancel != nil {
		l.cancel()
		l.cancel = nil
	}
	select {
	case <-l.done:
		l.done = nil
	case <-ctx.Done():
	}
}
