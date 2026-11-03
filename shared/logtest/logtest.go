// Package logtest captures what the code under test logs or prints, from every goroutine, and holds the content
// sentinel: a boundary's test sends the sentinel as content, then asserts it reaches neither the response nor the log
// (C21).
package logtest

import (
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
)

// Sentinel stands for a user's raw content in a test: send it where content goes, and assert that no response, log
// line or error holds it.
const Sentinel = "sentinel-c0ntent-4b1d"

// Writer keeps everything written to it, from any goroutine: a server's ErrorLog (log.New), a slog handler's output,
// or a command's. Its zero value is ready to use.
type Writer struct {
	mu      sync.Mutex
	text    strings.Builder
	waiting []wait
}

type wait struct {
	phrase string
	seen   chan struct{}
}

// Write keeps p, and closes the channel of each phrase that Seen waits for and the text now holds.
func (w *Writer) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	n, err := w.text.Write(p)
	text := w.text.String()
	w.waiting = slices.DeleteFunc(w.waiting, func(x wait) bool {
		if strings.Contains(text, x.phrase) {
			close(x.seen)
			return true
		}
		return false
	})
	return n, err
}

// String returns everything written so far.
func (w *Writer) String() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.text.String()
}

// T is the test a harness piece fails, in the harness's own tests: it keeps what the piece reports through Error or
// Errorf instead of failing, and holds its cleanups until End. Every other method is the embedded test's.
type T struct {
	testing.TB
	mu       sync.Mutex
	errors   []string
	cleanups []func()
}

// Helper does nothing: the lines T keeps are the piece's.
func (t *T) Helper() {}

// Error keeps its arguments, as fmt.Sprintln does without the newline.
func (t *T) Error(args ...any) { t.keep(strings.TrimSuffix(fmt.Sprintln(args...), "\n")) }

// Errorf keeps its message.
func (t *T) Errorf(format string, args ...any) { t.keep(fmt.Sprintf(format, args...)) }

func (t *T) keep(message string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.errors = append(t.errors, message)
}

// Cleanup holds f until End.
func (t *T) Cleanup(f func()) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.cleanups = append(t.cleanups, f)
}

// End runs the cleanups, last first, as a test's end does, and returns everything reported, in order.
func (t *T) End() []string {
	t.mu.Lock()
	cleanups := t.cleanups
	t.mu.Unlock()
	for _, f := range slices.Backward(cleanups) {
		f()
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	return slices.Clone(t.errors)
}

// Seen returns a channel that is closed once phrase has been written, at once if it already has been, even across
// two writes.
func (w *Writer) Seen(phrase string) <-chan struct{} {
	w.mu.Lock()
	defer w.mu.Unlock()
	seen := make(chan struct{})
	if strings.Contains(w.text.String(), phrase) {
		close(seen)
	} else {
		w.waiting = append(w.waiting, wait{phrase, seen})
	}
	return seen
}
