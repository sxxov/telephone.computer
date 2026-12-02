package sensitive

import (
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"testing"

	"telephone.computer/shared/harness/sink"
)

// An Err hands its error back only into a target of a concrete type the caller names, such as the *url.Error an HTTP
// client's failure holds, which shared/logging logs as its operation and cause. An interface names no type: it would
// take whichever error in the chain first has its methods, and that error's text prints the content the Err hides. An
// interface the Err itself fits takes the Err.
func TestErrHandsItsErrorOnlyToAConcreteTarget(t *testing.T) {
	t.Parallel()
	called := WrapErr(&url.Error{Op: "Post", URL: "https://api.example/v1?q=" + textContent, Err: io.ErrUnexpectedEOF})
	type unwrapper interface {
		error
		Unwrap() error
	}
	cases := []struct {
		name string
		// as reports whether errors.As or errors.AsType found a target, and what the target prints.
		as    func() (bool, string)
		found bool
	}{
		{"an interface the wrapped error fits", func() (bool, string) {
			var target interface{ Unwrap() error }
			return errors.As(failure, &target), fmt.Sprint(target)
		}, false},
		{"an interface, by AsType", func() (bool, string) {
			target, found := errors.AsType[unwrapper](failure)
			return found, fmt.Sprint(target)
		}, false},
		{"a named interface, through another wrap", func() (bool, string) {
			var target net.Error
			return errors.As(fmt.Errorf("llm: %w", called), &target), fmt.Sprint(target)
		}, false},
		{"an interface the Err itself fits", func() (bool, string) {
			var target fmt.Stringer
			return errors.As(failure, &target), fmt.Sprint(target)
		}, true},
		{"a concrete type, through another wrap", func() (bool, string) {
			var target *url.Error
			if !errors.As(fmt.Errorf("llm: %w", called), &target) {
				return false, ""
			}
			return true, target.Op + ": " + target.Err.Error()
		}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			found, printed := tc.as()
			if found != tc.found {
				t.Errorf("found %v, want %v", found, tc.found)
			}
			if form, held := sink.FindSentinel(printed); held {
				t.Errorf("leaked, %s: %s", form, printed)
			}
		})
	}
}
