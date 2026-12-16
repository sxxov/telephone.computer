// Package refusal is our server's refusal of a call as signed out, as both sides of the API meet it: the server's
// session gate builds it, and the core ends the device's session when it finds it. The SignedOut detail alone says it,
// never the code: SignIn and DeleteAccount also answer Unauthenticated for a provider's token that fails while the
// session lives.
package refusal

import (
	"errors"
	"fmt"

	"connectrpc.com/connect"

	apiv1 "telephone.computer/shared/gen/api/v1"
)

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
