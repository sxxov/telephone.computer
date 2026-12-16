package reply

import (
	"context"
	"sync"
)

// flight is one answer in flight, which each call for its key joins until done closes, and what the answer answers,
// set before done closes.
type flight[T any] struct {
	done   chan struct{}
	answer T
}

// flights are the answers in flight, by key K, each answering a T. The zero value holds none and is ready to use.
type flights[K comparable, T any] struct {
	mu    sync.Mutex
	byKey map[K]*flight[T]
}

// join returns the answer in flight for key, or starts run for it, detached from ctx and within answerTimeout, and
// keeps what run returns as the flight's answer. The flight leaves the map before done closes, so a call that comes
// after its end starts another.
func (fs *flights[K, T]) join(ctx context.Context, key K, run func(ctx context.Context) T) *flight[T] {
	fs.mu.Lock()
	defer fs.mu.Unlock()
	if f := fs.byKey[key]; f != nil {
		return f
	}
	if fs.byKey == nil {
		fs.byKey = map[K]*flight[T]{}
	}
	f := &flight[T]{done: make(chan struct{})}
	fs.byKey[key] = f
	go func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), answerTimeout)
		defer func() {
			cancel()
			fs.mu.Lock()
			delete(fs.byKey, key)
			fs.mu.Unlock()
			close(f.done)
		}()
		f.answer = run(ctx)
	}()
	return f
}

// wait returns f's answer once it ends, or the refusal of a call whose ctx ends first (refuseEndedAnswer), which
// leaves the answer running for the next call.
func (f *flight[T]) wait(ctx context.Context) (T, error) {
	select {
	case <-f.done:
		return f.answer, nil
	case <-ctx.Done():
		var none T
		return none, refuseEndedAnswer(ctx)
	}
}
