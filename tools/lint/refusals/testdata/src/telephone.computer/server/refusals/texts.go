package refusals

import (
	"errors"
	"fmt"
	"io/fs"
	"strconv"

	"connectrpc.com/connect"
)

// Limit is a constant a refusal may name.
const Limit = 10

// Prefix is a package-level variable, which another package may set to anything.
var Prefix = "refused"

var (
	errNoChat  = errors.New("no such chat")
	errTooMany = fmt.Errorf("over %d chats", Limit)
	errWrapped = fmt.Errorf("refused: %w", errNoChat)
	errJoined  = errors.Join(errNoChat, errTooMany)
	errNamed   = fmt.Errorf("refused %s", name()) // want `errNamed is a sentinel`
	errCopied  = errors.New(errNoChat.Error())    // want `errCopied is a sentinel`
	errLater   error
)

var errFirst, errSecond = twoErrors() // want `errFirst is a sentinel` `errSecond is a sentinel`

func name() string { return strconv.Itoa(Limit) }

// unchosen returns the request's text on one path.
func unchosen(chat string) error {
	if chat == "" {
		return errNoChat
	}
	return errors.New(chat)
}

func twoErrors() (error, error) { return errNoChat, errTooMany }

// Constant text: sentinels, here and in another package, errors.New of a constant, fmt.Errorf of constant text
// that wraps one with %w, errors.Join of constant text, and what a function of the package returns on every path.
func Constant(code connect.Code) []error {
	return []error{
		connect.NewError(code, errNoChat),
		connect.NewError(code, (errTooMany)),
		connect.NewError(code, errWrapped),
		connect.NewError(code, fs.ErrNotExist),
		connect.NewError(code, errors.New("no such chat")),
		connect.NewError(code, fmt.Errorf("chat %d of %d: %w", Limit, Limit, errNoChat)),
		connect.NewWireError(code, fmt.Errorf("%w: %w", errNoChat, errTooMany)),
		connect.NewError(code, errors.Join(errNoChat, errJoined)),
		connect.NewError(code, chosen(true)),
	}
}

// chosen returns a sentinel on every path, so what it returns is constant text.
func chosen(busy bool) error {
	if busy {
		return errTooMany
	}
	return errNoChat
}

// Requested builds a Connect error from what the request carried, or from what a call returned.
func Requested(chat string, n int) []error {
	_, err := strconv.Atoi(chat)
	return []error{
		connect.NewError(connect.CodeUnavailable, err),                                      // want `connect.NewError's error is text the client reads`
		connect.NewError(connect.CodeUnavailable, errors.New(chat)),                         // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, errors.New("no chat "+chat)),              // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("no chat %s", chat)),           // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("%w: %d", errNoChat, n)),       // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("chat: %w", err)),              // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, errors.New(err.Error())),                  // want `connect.NewError's error is text`
		connect.NewWireError(connect.CodeUnavailable, err),                                  // want `connect.NewWireError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("refused: %w", []any{err}...)), // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("%s: %w", Prefix, errNoChat)),  // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, errJoined),
		connect.NewError(connect.CodeUnavailable, errors.Join(errNoChat, errors.New(chat))), // want `connect.NewError.s error is text`
		connect.NewError(connect.CodeUnavailable, unchosen(chat)),                           // want `connect.NewError.s error is text`
	}
}

// Variables holds a function's own variables to what they are given.
func Variables(chat string, refusals []error) []error {
	why := errNoChat
	var later error
	later = errTooMany
	wrapped := fmt.Errorf("refused: %w", why)
	wrapped = fmt.Errorf("again: %w", wrapped)
	prefix, format := "refused", "over %d chats"
	mixed := errNoChat
	if chat != "" {
		mixed = errors.New(chat)
	}
	asked := chat
	_, failed := strconv.Atoi(chat)
	addressed := errNoChat
	fill(&addressed)
	var ranged error
	for _, ranged = range refusals {
	}
	return []error{
		connect.NewError(connect.CodeUnavailable, why),
		connect.NewError(connect.CodeUnavailable, later),
		connect.NewError(connect.CodeUnavailable, wrapped),
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("%s: %w", prefix, errNoChat)),
		connect.NewError(connect.CodeUnavailable, fmt.Errorf(format, Limit)),
		connect.NewError(connect.CodeUnavailable, errors.New(prefix)),
		connect.NewError(connect.CodeUnavailable, mixed),                                  // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("%s: %w", asked, errNoChat)), // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, failed),                                 // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, addressed),                              // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, ranged),                                 // want `connect.NewError's error is text`
	}
}

func fill(err *error) { *err = errTooMany }

// refused is given sentinels at every call, so its parameter is constant text.
func refused(code connect.Code, why error) error { return connect.NewError(code, why) }

// quoted is given the request once, so its parameter is no constant text.
func quoted(why error) error { return connect.NewError(connect.CodeUnavailable, why) } // want `connect.NewError's error is text`

// spread is variadic: its parameter is a slice, never constant text, and a call may give it nothing.
func spread(whys ...error) error { return connect.NewError(connect.CodeUnavailable, whys[0]) } // want `connect.NewError's error is text`

// valued is taken as a value, so any caller may give it anything.
func valued(why error) error { return connect.NewError(connect.CodeUnavailable, why) } // want `connect.NewError's error is text`

// paired is given another call's results one by one: its why is pair's second, errors.New of no constant.
func paired(n int, why error) error { return connect.NewError(connect.Code(n), why) } // want `connect.NewError's error is text`

func pair() (int, error) { return Limit, errors.New(name()) }

// Exported may be called from anywhere, with anything, and a value it gives its parameter does not change that.
func Exported(why error) error {
	if why == nil {
		why = errNoChat
	}
	return connect.NewError(connect.CodeUnavailable, why) // want `connect.NewError's error is text`
}

// Redeclared declares its parameter again, which leaves what a caller gave it before unseen.
func Redeclared(why error, chat string) error {
	if chat == "" {
		return connect.NewError(connect.CodeUnavailable, why) // want `connect.NewError's error is text`
	}
	n, why := Limit, errNoChat
	return connect.NewError(connect.Code(n), why) // want `connect.NewError's error is text`
}

type gate struct{}

// refuse is an unexported method, which an interface call of its name gives the request.
func (gate) refuse(why error) error { return connect.NewError(connect.CodeUnavailable, why) } // want `connect.NewError's error is text`

type refuser interface{ refuse(why error) error }

// Parameters calls the package's unexported functions and methods.
func Parameters(chat string, whys []error) []error {
	f := valued
	var r refuser = gate{}
	return []error{
		refused(connect.CodeUnavailable, errNoChat), refused(connect.CodeUnauthenticated, errWrapped),
		quoted(errNoChat), quoted(errors.New(chat)),
		spread(), spread(whys...),
		f(errNoChat),
		paired(pair()),
		gate{}.refuse(errNoChat), r.refuse(errors.New(chat)),
		func(why error) error { return connect.NewError(connect.CodeUnavailable, why) }(errNoChat), // given a sentinel
	}
}

// lastChat is what a request last named, which a method may read.
var lastChat string

type why int

func (why) Error() string { return lastChat }

type label int

func (label) String() string { return lastChat }

type count int

// Typed makes errors of constants whose types are no basic type: a method of one may return anything, and a type
// with none prints its constant, as a constant converted to one does.
func Typed(chat string) []error {
	lastChat = chat
	return []error{
		connect.NewError(connect.CodeUnavailable, why(1)),                     // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("%s", label(1))), // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("%d", count(1))),
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("%d", int(count(1)))),
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("%d", int(label(1)))), // a constant int, whose label is gone
	}
}

// landing keeps an error in a field, which is no sentinel: a value of its own, not one every Connect error shares.
type landing struct{ answer error }

func (l *landing) set(err error) { l.answer = err }

// Reassign gives sentinels their text again, which every Connect error carrying them would then read.
func Reassign(chat string, err error) bool {
	errNoChat = errors.New(chat)     // want `assigns the sentinel errNoChat`
	errLater = errTooMany            // want `assigns the sentinel errLater`
	fs.ErrNotExist = errNoChat       // want `assigns the sentinel ErrNotExist`
	return errors.As(err, &errLater) // want `addresses the sentinel errLater`
}

// refusal returns a sentinel, but its deferred literal may set its result to a panic's text after the return.
func refusal() (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("refused: %v", r)
		}
	}()
	return errNoChat
}

// Late makes errors of a result a deferred call sets, and of a count, which no constant is.
func Late(chats []string) []error {
	n := 0
	for range chats {
		n++
	}
	return []error{
		connect.NewError(connect.CodeUnavailable, refusal()),                // want `connect.NewError's error is text`
		connect.NewError(connect.CodeUnavailable, fmt.Errorf("over %d", n)), // want `connect.NewError's error is text`
	}
}
