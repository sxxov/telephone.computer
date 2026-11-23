// Package refusals is a tool's: no product rule's to check.
package refusals

import (
	"errors"

	"connectrpc.com/connect"
)

var Shared = connect.NewError(connect.CodeUnavailable, errors.New("down"))
