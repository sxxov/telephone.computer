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

type store struct {
	get      func() error
	both     func() (int, error)
	later    func() func() error
	refusals map[string]error
	list     []error
	fixed    [1]error
	seen     map[error]bool
}

// newStore keeps what a once's literal makes, in a constructor, and Connect errors in a map's, a slice's and an
// array's elements, each of which every call that returns it would share.
func newStore() *store {
	s := &store{refusals: map[string]error{ // want `keeps a \*connect.Error in the field refusals`
		"sign-in": refuse(),
	}}
	s.get = sync.OnceValue(func() error {
		return connect.NewError(connect.CodeUnavailable, ErrSignIn) // want `connect.NewError here makes one error that every call shares`
	})
	s.both = sync.OnceValues(func() (int, error) {
		return 0, refuseAs() // want `refuseAs here makes one error that every call shares`
	})
	s.later = sync.OnceValue(later) // a literal made at each of its calls
	s.later = sync.OnceValue(func() func() error {
		return func() error { return connect.NewError(connect.CodeUnavailable, ErrSignIn) }
	})
	s.refusals["x"] = connect.NewError(connect.CodeUnavailable, ErrSignIn) // want `keeps a \*connect.Error in an element of a map, a slice or an array`
	s.refusals["y"] = ErrSignIn
	s.list = []error{ErrSignIn, maybe(true)}     // want `keeps a \*connect.Error in the field list`
	s.list = append(s.list, ErrSignIn, refuse()) // want `keeps a \*connect.Error in the field list`
	s.list[0] = refuse()                         // want `keeps a \*connect.Error in an element`
	s.fixed = [1]error{refuseAs()}               // want `keeps a \*connect.Error in the field fixed`
	_ = []*service{{refusal: refuse()}}          // want `keeps a \*connect.Error in the field refusal`
	s.seen = map[error]bool{refuse(): true}      // want `keeps a \*connect.Error in the field seen`
	s.list = listed()                            // want `keeps a \*connect.Error in the field list`
	s.list = collected()                         // want `keeps a \*connect.Error in the field list`
	s.list = append(listed(), ErrSignIn)         // want `keeps a \*connect.Error in the field list`
	return s
}

// listed returns a slice of the errors it makes.
func listed() []error { return []error{ErrSignIn, refuse()} }

// collected returns, through a local, a slice of the errors it makes: new ones at each call, until one is kept.
func collected() []error {
	errs := []error{refuse()}
	errs = append(errs, refuseAs())
	return errs
}

// keep keeps what a local, a parameter of a function only the package calls, a literal called in place and a
// conversion, which holds what its operand does, are given.
func (s *service) keep(given error) {
	made := maybe(false)
	s.refusal = made                                 // want `keeps a \*connect.Error in the field refusal`
	s.refusal = given                                // want `keeps a \*connect.Error in the field refusal`
	s.refusal = func() error { return refuseAs() }() // want `keeps a \*connect.Error in the field refusal`
	s.refusal = func() error { return ErrSignIn }()
	s.refusal = error(refuse()) // want `keeps a \*connect.Error in the field refusal`
	s.refusal = error(ErrSignIn)
}

// keepAll keeps what it is given, which only plain sentinels are.
func (s *service) keepAll(given error) { s.refusal = given }

// Keep keeps what other packages' calls give it, which this package does not show, so it is trusted.
func (s *service) Keep(given error) { s.refusal = given }

func (s *service) give() {
	s.keep(refuse())
	s.keepAll(ErrSignIn)
}

var _, _, _ = newStore, collected, (*service).give
