// Package replicatest stands in for server/replica in other packages' tests: Landing answers in place of
// (*replica.Replica).Landed, which a write that removes access waits on, as the test sets, and counts the waits.
package replicatest

import (
	"context"
	"sync"
)

// Landing stands in for (*replica.Replica).Landed. Its zero value answers every call at once, as a bucket that has
// caught up does.
type Landing struct {
	mu     sync.Mutex
	calls  int
	answer error
	during func()
}

// Landed counts the call, runs the function During set, if any, and returns the answer Answer set.
func (l *Landing) Landed(context.Context) error {
	l.mu.Lock()
	l.calls++
	during, answer := l.during, l.answer
	l.mu.Unlock()
	if during != nil {
		during()
	}
	return answer
}

// Calls returns how many times Landed has been called.
func (l *Landing) Calls() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.calls
}

// Answer makes Landed return err from its next call on: nil once the bucket holds the write, or the refusal of a
// bucket that has not caught up.
func (l *Landing) Answer(err error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.answer = err
}

// During makes Landed run f at each call from its next on, before it answers: what the test checks while the write
// waits for its copy. Nil runs nothing.
func (l *Landing) During(f func()) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.during = f
}
