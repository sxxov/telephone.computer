package refusal_test

import (
	"errors"
	"fmt"
	"testing"

	"connectrpc.com/connect"

	"telephone.computer/shared/refusal"
)

// FindSignedOut finds the SignedOut detail BuildSignedOut adds, however the error is wrapped, and nothing else: not the
// code alone, nor another error.
func TestFindSignedOutFindsTheDetailAlone(t *testing.T) {
	t.Parallel()
	built := refusal.BuildSignedOut()
	if built.Code() != connect.CodeUnauthenticated || !errors.Is(built, refusal.ErrSignIn) || len(built.Details()) != 1 {
		t.Errorf("BuildSignedOut = %v; want Unauthenticated, wrapping ErrSignIn, with one detail", built)
	}
	for name, tc := range map[string]struct {
		err  error
		want bool
	}{
		"a refusal as signed out":        {err: built, want: true},
		"one wrapped":                    {err: fmt.Errorf("upload: %w", built), want: true},
		"Unauthenticated with no detail": {err: connect.NewError(connect.CodeUnauthenticated, refusal.ErrSignIn)},
		"another error":                  {err: refusal.ErrSignIn},
		"no error":                       {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := refusal.FindSignedOut(tc.err); got != tc.want {
				t.Errorf("FindSignedOut(%v) = %t; want %t", tc.err, got, tc.want)
			}
		})
	}
}

// Each refusal is the call's own: a header a handler sets on one never reaches another call refused, as it would if
// they shared one *connect.Error, whose headers Connect writes on every answer that returns it.
func TestEachRefusalIsItsCallsOwn(t *testing.T) {
	t.Parallel()
	first, second := refusal.BuildSignedOut(), refusal.BuildSignedOut()
	first.Meta().Set("Retry-After", "10")
	if first == second {
		t.Error("two refusals share one error")
	}
	if got := second.Meta().Get("Retry-After"); got != "" {
		t.Errorf("the next refusal carries the header the first was given, %q", got)
	}
}
