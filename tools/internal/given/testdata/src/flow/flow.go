// Package flow gives check and lenient values through each route the walk follows, and each it does not.
package flow

import (
	"errors"
	"fmt"
	"strconv"
)

func check(any)   {}
func lenient(any) {}

// trusted is a leaf the test trusts.
func trusted() error { return nil }

type label string

// shown prints what its String says, whatever it was made from.
type shown string

func (shown) String() string { return "" }

type plain string

const typed label = "typed"

// Leaves: constants of basic types and trusted calls are trusted; anything else the walk does not follow is not.
func Leaves(n int, err error) {
	check("constant")
	check(42)
	check(trusted())
	check(typed)           // want `check is given typed`
	check(strconv.Itoa(n)) // want `check is given strconv.Itoa\(n\)`
	check(err)             // want `check is given err`
	lenient(err)
}

// Followed: parentheses, conversions but to a type with methods (a constant is a leaf whole), and the operands of errors.Join and fmt.Errorf, each to its leaf.
func Followed(n int) {
	check(("constant"))
	check(string("constant"))
	check(error(trusted()))
	check(plain("constant")) // want `check is given plain\("constant"\)`
	text := "constant"
	check(plain(text))
	check(shown(text)) // want `check is given shown\(text\)`
	check(errors.Join(trusted(), trusted()))
	check(fmt.Errorf("refused: %w", trusted()))
	check(fmt.Errorf("refused %d: %w", n, trusted())) // want `check is given n`
	check(errors.Join(trusted(), errors.New("text"))) // want `check is given errors.New\("text"\)`
	check(fmt.Errorf("%w", []any{trusted()}...))      // want `check is given \[\]any`
}

// Variables: a function's own variables, by each value they are given, through each other and around a cycle.
func Variables(chat string) {
	why := trusted()
	var later error
	later = trusted()
	format := "over %d"
	wrapped := fmt.Errorf(format, 1)
	a, b := trusted(), trusted()
	a, b = b, a
	check(why)
	check(later)
	check(wrapped)
	check(a)
	mixed := trusted()
	if chat != "" {
		mixed = errors.New(chat) // want `check is given errors.New\(chat\)`
	}
	check(mixed)
	count := 1
	count += len(chat)
	check(count) // want `check is given count`
	n, err := strconv.Atoi(chat)
	check(err) // want `check is given err`
	_ = n
}

// Opened: a variable whose address is taken or that a range assigns may be given anything, which lenient trusts.
func Opened(refusals []error) {
	addressed := trusted()
	fill(&addressed)
	var ranged error
	for _, ranged = range refusals {
	}
	check(addressed) // want `check is given addressed`
	check(ranged)    // want `check is given ranged`
	lenient(addressed)
	lenient(ranged)
}

func fill(err *error) { *err = trusted() }

// given is given trusted values at every call, so its parameter is trusted.
func given(why error) { check(why) }

// quoted is given text once, which the walk reports where it is written.
func quoted(why error) { check(why) }

// generic is called, through its instantiation.
func generic[T any](T) {}

// valued is taken as a value, so any caller may give it anything.
func valued(why error) { check(why) } // want `check is given why`

// paired is given another call's results, which no expression shows one by one.
func paired(n int, why error) { check(why) } // want `check is given why`

func pair() (int, error) { return 1, trusted() }

// Exported may be called from anywhere, with anything.
func Exported(why error) { check(why) } // want `check is given why`

type gate struct{}

// refuse is a method, which a call through an interface reaches unseen.
func (gate) refuse(why error) { check(why) } // want `check is given why`

// Parameters calls the unexported functions, and a function literal, which is open.
func Parameters(chat string) {
	given(trusted())
	given(fmt.Errorf("%w", trusted()))
	quoted(trusted())
	quoted(errors.New(chat)) // want `check is given errors.New\(chat\)`
	f := valued // want `valued is taken as a value`
	(given)(trusted())
	generic[error](trusted())
	f(trusted())
	paired(pair())
	gate{}.refuse(trusted())
	func(why error) { check(why) }(trusted()) // want `check is given why`
	func(why error) { lenient(why) }(errors.New(chat))
}

// made returns trusted values on every path; mixed does not; itself returns itself, a cycle.
func made(ok bool) error {
	if ok {
		return trusted()
	}
	return fmt.Errorf("%w", trusted())
}

func unmade(chat string) error {
	if chat == "" {
		return trusted()
	}
	return errors.New(chat) // want `check is given errors.New\(chat\)`
}

func itself(n int) error {
	if n == 0 {
		return trusted()
	}
	return itself(n - 1)
}

func named() (err error) {
	err = trusted()
	return
}

// redeclared declares its named result again, which keeps it no function's own variable.
func redeclared() (err error) {
	n, err := 1, trusted()
	check(err) // want `check is given err`
	return errors.Join(err, fmt.Errorf("%d", n))
}

// wraps returns a trusted value; its literal's return is the literal's own.
func wraps(chat string) error {
	later := func() error { return errors.New(chat) }
	_ = later
	return trusted()
}

// formatted returns two results, which a call spreads into fmt.Errorf's operands.
func formatted() (string, error) { return "%w", trusted() }

// shared is a package's variable, which no walk follows.
var shared = trusted()

// Results: a call of the package's function by what each of its returns gives.
func Results(chat string) {
	check(made(true))
	check(unmade(chat))
	check(itself(3))
	check(named()) // want `check is given named\(\)`
	check(wraps(chat))
	check(fmt.Errorf(formatted())) // want `check is given formatted\(\)`
	check(shared)                  // want `check is given shared`
	_, err := pair()
	check(err) // want `check is given err`
}
