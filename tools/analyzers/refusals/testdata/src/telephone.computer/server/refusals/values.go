package refusals

import (
	"errors"

	"connectrpc.com/connect"
)

// newErr holds connect.NewError, so what each call of it carries no rule sees.
var newErr = connect.NewError // want `connect.NewError taken as a value makes a Connect error whose text no rule sees`

func build(f func(connect.Code, error) *connect.Error, why error) error {
	return f(connect.CodeUnavailable, why)
}

// Values takes the constructors as values, and calls one through parentheses, which is still a call.
func Values(chat string) []error {
	f := connect.NewError // want `connect.NewError taken as a value`
	return []error{
		f(connect.CodeUnavailable, errors.New(chat)),
		newErr(connect.CodeUnavailable, errors.New(chat)),
		build(connect.NewWireError, errors.New(chat)), // want `connect.NewWireError taken as a value`
		(connect.NewError)(connect.CodeUnavailable, errNoChat),
		(connect.NewError)(connect.CodeUnavailable, errors.New(chat)), // want `connect.NewError's error is text`
	}
}
