package refusals

import (
	"sync"

	"connectrpc.com/connect"
)

// once runs its literal the first time it is called, and keeps what it returned: one error every call shares.
var once = sync.OnceValue(func() error {
	return connect.NewError(connect.CodeUnavailable, ErrSignIn) // want `connect.NewError here makes one error that every call shares`
})

var onceBoth = sync.OnceValues(func() (int, error) {
	return 0, connect.NewError(connect.CodeUnavailable, ErrSignIn) // want `connect.NewError here makes one error that every call shares`
})

// refuseAs makes an error at each call, through refuse, and returns it as an error.
func refuseAs() error { return refuse() }

// maybe makes one on one path only.
func maybe(ok bool) error {
	if ok {
		return nil
	}
	return connect.NewWireError(connect.CodeUnavailable, ErrSignIn)
}

// later returns a literal that makes one at each of its calls, which makes later no maker of one.
func later() func() error {
	return func() error { return connect.NewError(connect.CodeUnavailable, ErrSignIn) }
}

type service struct {
	refusal error
	code    connect.Code
	retry   func() error
}

// newService keeps a Connect error in a field of what may outlive the call that made it.
func newService() *service {
	_ = service{refuse(), connect.CodeUnavailable, nil}             // want `keeps a \*connect.Error in the field refusal, which may outlive the call`
	return &service{refusal: refuseAs(), code: connect.CodeOf(nil)} // want `keeps a \*connect.Error in the field refusal`
}

func (s *service) reset(ok bool) {
	s.refusal = maybe(ok)                                            // want `keeps a \*connect.Error in the field refusal`
	s.refusal = connect.NewError(connect.CodeUnavailable, ErrSignIn) // want `keeps a \*connect.Error in the field refusal`
	s.refusal, s.code = (refuse()), connect.CodeUnavailable          // want `keeps a \*connect.Error in the field refusal`
	s.refusal = ErrSignIn
	s.retry = later()
}

// Call makes a Connect error in the call that returns it, of the sentinel the service keeps.
func (s *service) Call() error {
	refusal := s.refusal
	return refusal
}

var _, _, _, _ = once, onceBoth, newService, (*service).reset
