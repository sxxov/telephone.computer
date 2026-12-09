package rebuild

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"
)

func TestRunPacedStepsUntilDoneFailedOrStopped(t *testing.T) {
	t.Parallel()
	failed := errors.New("step failed")
	for name, tc := range map[string]struct {
		outcomes []error // nil continues, errDone finishes
		cancelAt int
		want     error
		steps    int
	}{
		"done":    {outcomes: []error{nil, nil, errDone}, want: nil, steps: 3},
		"failed":  {outcomes: []error{nil, failed}, want: failed, steps: 2},
		"stopped": {outcomes: []error{nil, nil, nil}, cancelAt: 2, want: context.Canceled, steps: 2},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()
				began, steps := time.Now(), 0
				err := RunPaced(ctx, func(context.Context) (bool, error) {
					outcome := tc.outcomes[steps]
					if steps++; steps == tc.cancelAt {
						cancel()
					}
					if errors.Is(outcome, errDone) {
						return true, nil
					}
					return false, outcome
				})
				if !errors.Is(err, tc.want) || steps != tc.steps {
					t.Fatalf("RunPaced = %v after %d steps, want %v after %d", err, steps, tc.want, tc.steps)
				}
				if paused := time.Since(began); tc.want == nil && paused != Pause*time.Duration(tc.steps-1) {
					t.Errorf("the steps took %v, want a pause between each", paused)
				}
			})
		})
	}
}

// A rebuild canceled before its first step returns the cancellation without taking a step.
func TestAnAlreadyCanceledRebuildRunsNoSteps(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	err := RunPaced(ctx, func(context.Context) (bool, error) {
		t.Error("the canceled rebuild ran a step")
		return true, nil
	})
	if !errors.Is(err, context.Canceled) {
		t.Errorf("the canceled rebuild returned %v, want context.Canceled", err)
	}
}

var errDone = errors.New("done")
