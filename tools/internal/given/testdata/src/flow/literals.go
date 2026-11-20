package flow

import (
	"errors"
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
