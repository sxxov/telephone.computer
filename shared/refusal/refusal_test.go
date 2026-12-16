package refusal_test

import (
	"errors"
	"fmt"
	"testing"
	"time"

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

// FindExhaustedRetry finds the time a ResourceExhausted refusal names in Retry-After, however the error is wrapped, and
// nothing for another code, a refusal that names no time, or another error.
func TestFindExhaustedRetryFindsTheTimeAnExhaustedRefusalNames(t *testing.T) {
	t.Parallel()
	refuse := func(code connect.Code, retry string) error {
		refused := connect.NewError(code, errors.New("refused"))
		if retry != "" {
			refused.Meta().Set("Retry-After", retry)
		}
		return refused
	}
	for name, tc := range map[string]struct {
		err   error
		want  time.Duration
		found bool
	}{
		"a spent quota":              {err: refuse(connect.CodeResourceExhausted, "259200"), want: 72 * time.Hour, found: true},
		"one wrapped":                {err: fmt.Errorf("ask: %w", refuse(connect.CodeResourceExhausted, "5")), want: 5 * time.Second, found: true},
		"exhausted naming no time":   {err: refuse(connect.CodeResourceExhausted, "")},
		"exhausted naming nonsense":  {err: refuse(connect.CodeResourceExhausted, "soon")},
		"another code naming a time": {err: refuse(connect.CodeUnavailable, "5")},
		"another error":              {err: errors.New("refused")},
		"no error":                   {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got, found := refusal.FindExhaustedRetry(tc.err); got != tc.want || found != tc.found {
				t.Errorf("FindExhaustedRetry = %v, %t; want %v, %t", got, found, tc.want, tc.found)
			}
		})
	}
}
