package bucket_test

import (
	"errors"
	"testing"

	"telephone.computer/server/harness/bucket"
)

// A Landing answers at once until told otherwise, then as it was told, runs what the test checks during each wait, and
// counts every wait.
func TestALandingAnswersAsItIsTold(t *testing.T) {
	t.Parallel()
	var l bucket.Landing
	if err := l.Wait(t.Context()); err != nil || l.CountCalls() != 1 {
		t.Fatalf("a new Landing = %v after %d calls; want nil after one", err, l.CountCalls())
	}
	refused := errors.New("not landed")
	ran := 0
	l.Answer(refused)
	l.RunDuring(func() { ran++ })
	if err := l.Wait(t.Context()); !errors.Is(err, refused) || ran != 1 || l.CountCalls() != 2 {
		t.Errorf("after Answer and During, Landed = %v, ran %d times, after %d calls; want the refusal, once, after two",
			err, ran, l.CountCalls())
	}
	l.Answer(nil)
	l.RunDuring(nil)
	if err := l.Wait(t.Context()); err != nil || ran != 1 || l.CountCalls() != 3 {
		t.Errorf("once cleared, Landed = %v, ran %d times, after %d calls; want nil, still once, after three", err, ran,
			l.CountCalls())
	}
}
