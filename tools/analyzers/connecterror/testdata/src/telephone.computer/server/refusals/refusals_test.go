package refusals

import "connectrpc.com/connect"

// A test may keep one error to compare against.
var want = connect.NewError(connect.CodeUnauthenticated, ErrSignIn)

var _ = want
