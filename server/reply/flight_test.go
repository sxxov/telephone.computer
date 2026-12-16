package reply

import (
	"context"
	"testing"

	"connectrpc.com/connect"
)

// A call for a key in flight joins its answer and waits for it; one whose context ends first is refused by its code
// and leaves the answer running; and once the answer has ended, a call for the key starts another.
func TestACallJoinsTheAnswerInFlightForItsKey(t *testing.T) {
	t.Parallel()
	var fs flights[string, int]
	release, runs := make(chan struct{}), 0
	run := func(context.Context) int {
		runs++
		<-release
		return runs
	}
	first := fs.join(t.Context(), "k", run)
	if joined := fs.join(t.Context(), "k", run); joined != first {
		t.Fatal("a second call for the key in flight started another answer")
	}
	ended, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := first.wait(ended); connect.CodeOf(err) != connect.CodeCanceled {
		t.Errorf("a call whose context ended waits with %v; want Canceled", connect.CodeOf(err))
	}
	close(release)
	if answer, err := first.wait(t.Context()); answer != 1 || err != nil {
		t.Errorf("the answer is %d, %v; want the one run's", answer, err)
	}
	if answer, err := fs.join(t.Context(), "k", run).wait(t.Context()); answer != 2 || err != nil {
		t.Errorf("a call after the answer ended answers %d, %v; want a second run's", answer, err)
	}
}
