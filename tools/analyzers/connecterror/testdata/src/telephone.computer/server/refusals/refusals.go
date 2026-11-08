package refusals

import (
	"errors"

	"connectrpc.com/connect"
)

// A plain sentinel, wrapped by each call that returns it.
var ErrSignIn = errors.New("sign in")

func refuse() error { return connect.NewError(connect.CodeUnauthenticated, ErrSignIn) }

var shared = connect.NewError(connect.CodeUnauthenticated, ErrSignIn) // want `shared holds a \*connect.Error that every call shares` `connect.NewError here makes one error that every call shares`

var asError error = connect.NewError(connect.CodeUnavailable, ErrSignIn) // want `asError holds a \*connect.Error` `connect.NewError here makes one error`

// newRefusal makes a new error at each call, so the one call a package-level value makes is shared.
func newRefusal() *connect.Error { return connect.NewError(connect.CodeUnavailable, ErrSignIn) }

var errRefused error = newRefusal() // want `errRefused holds a \*connect.Error` `newRefusal here makes one error that every call shares`

var (
	wire     = []error{connect.NewWireError(connect.CodeUnavailable, ErrSignIn)} // want `connect.NewWireError here`
	byCode   map[connect.Code]*connect.Error                                     // want `byCode holds a \*connect.Error`
	notMod   = connect.NewNotModifiedError(nil)                                  // want `notMod holds` `connect.NewNotModifiedError here`
	deferred = func() error { return connect.NewError(connect.CodeUnavailable, ErrSignIn) }
	code     = connect.CodeOf(ErrSignIn)
)

func decorate() error {
	var local *connect.Error = connect.NewError(connect.CodeUnavailable, ErrSignIn)
	local.Meta().Set("Retry-After", "10")
	return local
}

var _, _, _ = refuse, decorate, deferred
var _ = code
