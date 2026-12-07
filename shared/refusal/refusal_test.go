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
	if built.Code() != connect.CodeUnauthenticated || !errors.Is(built, refusal.ErrSignIn) {
		t.Errorf("BuildSignedOut = %v; want Unauthenticated, wrapping ErrSignIn", built)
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
