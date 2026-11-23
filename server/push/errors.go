package push

import (
	"errors"

	"telephone.computer/server/push/fcm"
)

// ErrNoGateway refuses a token of a gateway the server rings no device through.
var ErrNoGateway = errors.New("the server rings no device through this push gateway")

// ErrGone says the gateway takes no install with the token: the app was uninstalled, or the token never was one.
var ErrGone = fcm.ErrGone

// ErrForeign says the token belongs to a different sender's project.
var ErrForeign = fcm.ErrForeign
