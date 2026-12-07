package push

import (
	"errors"
)

// The refusals Gateways.Send answers with, whichever gateway refused. They are push's own, not a sender's, since
// SetPushRegistration hands their text to the device, which must not read one gateway's words for another's token.
var (
	// ErrNoGateway refuses a token of a gateway the server rings no device through.
	ErrNoGateway = errors.New("the server rings no device through this push gateway")
	// ErrGone says the gateway takes no install with the token: the app was uninstalled, or the token never was one.
	ErrGone = errors.New("the push gateway takes no install with this token")
	// ErrForeign says the token belongs to a different sender: another project's, or another app's.
	ErrForeign = errors.New("this push token belongs to another sender")
)
