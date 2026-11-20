package flow

import (
	"errors"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

// Literals: a function literal that only followed calls run (given.Index.Followed's parameters), or that another
// package's pure function runs, is given what they hand it, and hands back what it writes through its parameters. One
// handed to a parameter used other than called, to an exported function, to a function that is not pure, or to a pure
// one handed another function too, stays open.
func Literals(chat string) {
	withTrusted(func(why error) { check(why) })
	withMade(chat, func(why error) { lenient(why) })
	filled(func(into []error) { into[0] = errors.New(chat) }) // want `check is given errors.New\(chat\)`
	handOn(func(why error) { check(why) })                    // want `check is given why`
	Unknown(func(why error) { check(why) })                   // want `check is given why`
	_ = strings.IndexFunc("constant", func(r rune) bool { check(r); return false })
	_ = strings.IndexFunc(strconv.Quote(chat), func(r rune) bool { lenient(r); return false }) // want `lenient is given strconv.Quote\(chat\)`
	sort.Slice([]int{}, func(i, _ int) bool { check(i); return false })                        // want `check is given i`
	_ = slices.SortedFunc(func(yield func(error) bool) { yield(errors.New(chat)) },
		func(a, _ error) int { check(a); return 0 }) // want `check is given a`
}

// withTrusted and withMade only call what they are handed.
func withTrusted(do func(error)) { do(trusted()) }

func withMade(chat string, do func(error)) { do(errors.New(chat)) } // want `lenient is given errors.New\(chat\)`

// filled hands its literal a slice, into which the literal writes.
func filled(do func([]error)) {
	errs := make([]error, 1)
	do(errs)
	check(errs)
}

// handOn stores what it is handed, which may then be run with anything.
func handOn(do func(error)) { later = do }

var later func(error)

// Unknown's callers are unknown.
func Unknown(do func(error)) { do(trusted()) }

// Reached: a literal handed to a method (one a method expression also calls too), a generic function or a pure method
// is given what runs it hands it: what the method's calls of its parameter hand it, a deferred literal's calls too, and
// what the pure method is handed, its receiver too. One handed to an interface method one of whose methods stores it
// stays open.
func Reached(chat string, h hander, other func(error)) {
	h.hand(func(why error) { check(why) }) // want `check is given why`
	maker{}.make(chat, func(why error) { lenient(why) })
	walker{}.walk(chat, func(why error) { check(why) })
	walker.walk(walker{}, chat, other)
	pattern := regexp.MustCompile("x")
	_ = pattern.ReplaceAllStringFunc(strconv.Quote(chat), func(s string) string { lenient(s); return s }) // want `lenient is given strconv.Quote\(chat\)`
	applied(strconv.Quote(chat), func(s string) { lenient(s) })                                           // want `lenient is given strconv.Quote\(chat\)`
	deferred(chat, func(why error) { lenient(why) })
}

// hander's methods hand on what they are handed: handing runs it, keeping stores it.
type hander interface{ hand(do func(error)) }

type handing struct{}

func (handing) hand(do func(error)) { do(trusted()) }

type keeping struct{ kept func(error) }

func (k *keeping) hand(do func(error)) { k.kept = do }

// maker's make runs what it is handed with what it made.
type maker struct{}

func (maker) make(chat string, do func(error)) { do(errors.New(chat)) } // want `lenient is given errors.New\(chat\)`

// walker's walk runs what it is handed, which a method expression calls too.
type walker struct{}

func (walker) walk(chat string, do func(error)) { do(errors.New(chat)) } // want `check is given errors.New\(chat\)` `lenient is given errors.New\(chat\)`

// Expressed: a method expression's call hands the method its receiver, then its parameters, and a literal it is
// handed what the method's calls of that parameter hand it.
func Expressed(chat string) {
	says.say(says{}, errors.New(chat))   // want `lenient is given errors.New\(chat\)`
	word.said(word(strconv.Quote(chat))) // want `lenient is given word\(strconv.Quote\(chat\)\)`
	walker.walk(walker{}, chat, func(why error) { lenient(why) })
}

// says and word judge what they are handed, and their receiver.
type says struct{}

func (says) say(why error) { lenient(why) }

type word string

func (w word) said() { lenient(w) }

// applied runs what it is handed with its value.
func applied[T any](v T, do func(T)) { do(v) }

// deferred runs what it is handed from a deferred literal.
func deferred(chat string, do func(error)) {
	defer func() { do(errors.New(chat)) }() // want `lenient is given errors.New\(chat\)`
}

// Declared: a declared function handed to a call that runs it as it would a literal, a method expression's call too,
// and taken as a value nowhere else, is given what that call hands it. One handed to a function that keeps it, to one
// that is not pure, through a conversion, or taken as a value elsewhere too, stays open.
func Declared(chat string) {
	withTrusted(checkedWhy)                                 // want `checkedWhy is taken as a value`
	withQuoted(chat, lenientWord)                           // want `lenientWord is taken as a value`
	_ = strings.IndexFunc(strconv.Quote(chat), lenientRune) // want `lenient is given strconv.Quote\(chat\)` `lenientRune is taken as a value`
	handOn(checkedKept)                                     // want `checkedKept is taken as a value`
	sort.Slice([]int{}, lessChecked)                        // want `lessChecked is taken as a value`
	withTrusted(checkedTwice)                               // want `checkedTwice is taken as a value`
	later = checkedTwice                                    // want `checkedTwice is taken as a value`
	teller.tell(teller{}, lenientTold, chat)                // want `lenientTold is taken as a value`
	withTrusted(handler(checkedConverted))                  // want `checkedConverted is taken as a value`
}

// teller's tell, which Declared calls as a method expression, runs what it is handed first after its receiver, ahead of chat.
type teller struct{}

func (teller) tell(do func(string), chat string) { do(strconv.Quote(chat)) } // want `lenient is given strconv.Quote\(chat\)`

// handler is a function type a declared function converts to, which hides it from the call that runs it.
type handler func(error)

// withQuoted only calls what it is handed.
func withQuoted(chat string, do func(string)) { do(strconv.Quote(chat)) } // want `lenient is given strconv.Quote\(chat\)`

// The functions Declared hands on judge what they are given.
func checkedWhy(why error)       { check(why) }
func lenientWord(s string)       { lenient(s) }
func lenientRune(r rune) bool    { lenient(r); return false }
func checkedKept(why error)      { check(why) }             // want `check is given why`
func lessChecked(i, _ int) bool  { check(i); return false } // want `check is given i`
func checkedTwice(why error)     { check(why) }             // want `check is given why`
func lenientTold(s string)       { lenient(s) }
func checkedConverted(why error) { check(why) } // want `check is given why`

// FollowedResults: a followed parameter's call (given.Index.Followed) returns what each function it may run returns. Another
// function-typed parameter's call is a leaf.
func FollowedResults(chat string) {
	check(madeBy(func() error { return errors.New(chat) })) // want `check is given errors.New\(chat\)`
	check(trustedBy(func() error { return trusted() }))
	check(trustedBy(trusted)) // want `trusted is taken as a value`
	check(MadeByAny(func() error { return trusted() }))
}

// madeBy, trustedBy and MadeByAny return what what they are handed returns; MadeByAny's callers are unknown.
func madeBy(do func() error) error    { return do() }
func trustedBy(do func() error) error { return do() }
func MadeByAny(do func() error) error { return do() } // want `check is given do\(\)`
