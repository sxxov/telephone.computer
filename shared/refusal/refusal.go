// Package refusal is our server's refusals of a call as both sides of the API meet them. A refusal as signed out: the
// server's session gate builds it, and the core ends the device's session when it finds it; the SignedOut detail alone
// says it, never the code, since SignIn and DeleteAccount also answer Unauthenticated for a provider's token that fails
// while the session lives. And a refusal that names when to call again: ResourceExhausted with Retry-After, which a
// spent quota answers, and the core reads to wait or to say until when.
package refusal

import (
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/shared/direct"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// FindExhaustedRetry returns how long a ResourceExhausted refusal asks the caller to wait before calling again, as its
// Retry-After names it (direct.RetryAfter): memorising's quota, a busy server and a Space's spent month of suggestions
// refuse so. It reports false for any other error, however wrapped, and for one that names no time.
func FindExhaustedRetry(err error) (time.Duration, bool) {
	var refused *connect.Error
	if !errors.As(err, &refused) || refused == nil || refused.Code() != connect.CodeResourceExhausted {
		return 0, false
	}
	if after := direct.RetryAfter(refused.Meta()); after >= 0 {
		return after, true
	}
	return 0, false
}

// ErrSignIn is why a call is refused as signed out: it carries no live session.
var ErrSignIn = errors.New("the call carries no live session: sign in, then call with the session token SignIn " +
	"returns")

// BuildSignedOut returns a refusal of a call as signed out: Unauthenticated with ErrSignIn and the SignedOut detail. It
// is the server's session gate's answer to a call without a live session, and a handler's whose device was signed out
// while the call ran. Each call gets its own error, so the response headers a handler sets on one never reach another.
func BuildSignedOut() *connect.Error {
	detail, err := connect.NewErrorDetail(&apiv1.SignedOut{})
	if err != nil {
		// An empty generated message always encodes: a failure is a broken build, not a call's.
		panic(fmt.Errorf("refusal: encode the SignedOut detail: %w", err))
	}
	refused := connect.NewError(connect.CodeUnauthenticated, ErrSignIn)
	refused.AddDetail(detail)
	return refused
}

// FindSignedOut reports whether err is a refusal as signed out: a *connect.Error carrying the SignedOut detail,
// whatever its code.
func FindSignedOut(err error) bool {
	var refused *connect.Error
	if !errors.As(err, &refused) {
		return false
	}
	for _, detail := range refused.Details() {
		value, err := detail.Value()
		if _, ok := value.(*apiv1.SignedOut); err == nil && ok {
			return true
		}
	}
	return false
}
