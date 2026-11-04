package replicatest_test

import (
	"errors"
	"testing"

	"telephone.computer/server/replica/replicatest"
)

// A Landing answers at once until told otherwise, then as it was told, runs what the test checks during each wait, and
// counts every wait.
func TestALandingAnswersAsItIsTold(t *testing.T) {
	t.Parallel()
	var l replicatest.Landing
	if err := l.Landed(t.Context()); err != nil || l.Calls() != 1 {
		t.Fatalf("a new Landing = %v after %d calls; want nil after one", err, l.Calls())
	}
	refused := errors.New("not landed")
	ran := 0
	l.Answer(refused)
	l.During(func() { ran++ })
	if err := l.Landed(t.Context()); !errors.Is(err, refused) || ran != 1 || l.Calls() != 2 {
		t.Errorf("after Answer and During, Landed = %v, ran %d times, after %d calls; want the refusal, once, after two",
			err, ran, l.Calls())
	}
	l.Answer(nil)
	l.During(nil)
	if err := l.Landed(t.Context()); err != nil || ran != 1 || l.Calls() != 3 {
		t.Errorf("once cleared, Landed = %v, ran %d times, after %d calls; want nil, still once, after three", err, ran,
			l.Calls())
	}
}
