// Package bucket stands in for server/replica in other packages' tests: Landing answers in place of
// (*replica.Replica).AwaitLanded, which a write that removes access waits on, as the test sets, and counts the waits.
package bucket

import (
	"context"
	"sync"
)

// Landing stands in for (*replica.Replica).AwaitLanded. Its zero value answers every call at once, as a bucket that has
// caught up does.
type Landing struct {
	mu     sync.Mutex
	calls  int
	answer error
	during func()
}

// Wait counts the call, runs the function RunDuring set, if any, and returns the answer Answer set.
func (l *Landing) Wait(context.Context) error {
	l.mu.Lock()
	l.calls++
	during, answer := l.during, l.answer
	l.mu.Unlock()
	if during != nil {
		during()
	}
	return answer
}

// CountCalls returns how many times Wait has been called.
func (l *Landing) CountCalls() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.calls
}

// Answer makes Wait return err from its next call on: nil once the bucket holds the write, or the refusal of a
// bucket that has not caught up.
func (l *Landing) Answer(err error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.answer = err
}

// RunDuring makes Wait run f at each call from its next on, before it answers: what the test checks while the write
// waits for its copy. Nil runs nothing.
func (l *Landing) RunDuring(f func()) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.during = f
}
