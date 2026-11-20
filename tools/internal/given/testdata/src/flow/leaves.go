package flow

import (
	"errors"
	"fmt"
	"strconv"
)

func leaves(any) {}

// Every: the fold reaches every leaf a value is given, each once, the ones check trusts too: a constant whole, a
// call the walk does not follow, and the name of an open variable, where check stops at the first it does not trust.
// nil holds nothing.
func Every(chat string, err error) {
	why := errors.New(chat) // want `check is given errors.New\(chat\)` `leaves reaches errors.New\(chat\)`
	if chat == "" {
		why = nil
	}
	check(errors.Join(why, err))
	leaves(errors.Join(why, err, why, fmt.Errorf("refused %d", 3))) // want `leaves reaches err, hidden` `leaves reaches "refused %d"` `leaves reaches 3`
}

// Counted: a range's index is a value no expression shows, whose name is a leaf.
func Counted(errs []error) {
	for i := range errs {
		leaves(i) // want `leaves reaches i, hidden`
	}
}

// Shown: an open variable's name is a hidden leaf, and the fold goes on through what the package shows it is given.
// check stops at the hidden leaf, the first it does not trust.
func Shown(chat string) {
	quoted := strconv.Quote(chat) // want `leaves reaches strconv.Quote\(chat\)$`
	keep(&quoted)
	leaves(quoted) // want `leaves reaches quoted, hidden`
	check(quoted)  // want `check is given quoted`
}

func keep(*string) {}

// Looped: a cycle of calls adds no leaf, and the fold ends.
func Looped(n int) { leaves(looped(n)) }

func looped(n int) error {
	if n == 0 {
		return strconv.ErrRange // want `leaves reaches strconv.ErrRange`
	}
	return looped(n - 1)
}

// Swapped: a cycle of two variables, each given a leaf, reaches both leaves from either.
func Swapped(chat string) {
	a := strconv.Quote(chat)     // want `leaves reaches strconv.Quote\(chat\)` `leaves reaches strconv.Quote\(chat\)`
	b := strconv.Itoa(len(chat)) // want `leaves reaches strconv.Itoa\(len\(chat\)\)` `leaves reaches strconv.Itoa\(len\(chat\)\)`
	for range chat {
		a, b = b, a
	}
	leaves(a)
	leaves(b)
}

// Doubled: e0 to e29 each join the next twice, down to one leaf; a fold that kept a leaf once for each path to it
// would hold 2^30.
func Doubled() { leaves(e0()) }

func e0() error  { return errors.Join(e1(), e1()) }
func e1() error  { return errors.Join(e2(), e2()) }
func e2() error  { return errors.Join(e3(), e3()) }
func e3() error  { return errors.Join(e4(), e4()) }
func e4() error  { return errors.Join(e5(), e5()) }
func e5() error  { return errors.Join(e6(), e6()) }
func e6() error  { return errors.Join(e7(), e7()) }
func e7() error  { return errors.Join(e8(), e8()) }
func e8() error  { return errors.Join(e9(), e9()) }
func e9() error  { return errors.Join(e10(), e10()) }
func e10() error { return errors.Join(e11(), e11()) }
func e11() error { return errors.Join(e12(), e12()) }
func e12() error { return errors.Join(e13(), e13()) }
func e13() error { return errors.Join(e14(), e14()) }
func e14() error { return errors.Join(e15(), e15()) }
func e15() error { return errors.Join(e16(), e16()) }
func e16() error { return errors.Join(e17(), e17()) }
func e17() error { return errors.Join(e18(), e18()) }
func e18() error { return errors.Join(e19(), e19()) }
func e19() error { return errors.Join(e20(), e20()) }
func e20() error { return errors.Join(e21(), e21()) }
func e21() error { return errors.Join(e22(), e22()) }
func e22() error { return errors.Join(e23(), e23()) }
func e23() error { return errors.Join(e24(), e24()) }
func e24() error { return errors.Join(e25(), e25()) }
func e25() error { return errors.Join(e26(), e26()) }
func e26() error { return errors.Join(e27(), e27()) }
func e27() error { return errors.Join(e28(), e28()) }
func e28() error { return errors.Join(e29(), e29()) }
func e29() error { return strconv.ErrRange } // want `leaves reaches strconv.ErrRange`

// Which: a leaf that is a call giving several values says which result it is, and a comma-ok's ok holds nothing.
func Which(chat string, kept map[string]error) {
	n, err := strconv.Atoi(chat) // want `leaves reaches strconv.Atoi\(chat\), result 0` `leaves reaches strconv.Atoi\(chat\), result 1`
	leaves(n)
	leaves(err)
	_, ok := kept[chat]
	leaves(ok)
	why, found := kept[chat] // want `check is given kept`
	leaves(found)
	check(why)
}

// Whole: a value Follow names in its own place is a leaf, whatever the walk would follow through it.
func Whole(n int) {
	leaves(whole(n)) // want `leaves reaches whole\(n\)`
}

func whole(n int) string { return strconv.Itoa(n) }

// Ringed: c0 to c29 each join the next twice, and c29 joins c0 and one leaf, so every link sits in one cycle; a walk
// that followed a cycle's member again on each path that reaches it while the cycle is open would follow 2^30.
func Ringed() { leaves(c0()) }

func c0() error  { return errors.Join(c1(), c1()) }
func c1() error  { return errors.Join(c2(), c2()) }
func c2() error  { return errors.Join(c3(), c3()) }
func c3() error  { return errors.Join(c4(), c4()) }
func c4() error  { return errors.Join(c5(), c5()) }
func c5() error  { return errors.Join(c6(), c6()) }
func c6() error  { return errors.Join(c7(), c7()) }
func c7() error  { return errors.Join(c8(), c8()) }
func c8() error  { return errors.Join(c9(), c9()) }
func c9() error  { return errors.Join(c10(), c10()) }
func c10() error { return errors.Join(c11(), c11()) }
func c11() error { return errors.Join(c12(), c12()) }
func c12() error { return errors.Join(c13(), c13()) }
func c13() error { return errors.Join(c14(), c14()) }
func c14() error { return errors.Join(c15(), c15()) }
func c15() error { return errors.Join(c16(), c16()) }
func c16() error { return errors.Join(c17(), c17()) }
func c17() error { return errors.Join(c18(), c18()) }
func c18() error { return errors.Join(c19(), c19()) }
func c19() error { return errors.Join(c20(), c20()) }
func c20() error { return errors.Join(c21(), c21()) }
func c21() error { return errors.Join(c22(), c22()) }
func c22() error { return errors.Join(c23(), c23()) }
func c23() error { return errors.Join(c24(), c24()) }
func c24() error { return errors.Join(c25(), c25()) }
func c25() error { return errors.Join(c26(), c26()) }
func c26() error { return errors.Join(c27(), c27()) }
func c27() error { return errors.Join(c28(), c28()) }
func c28() error { return errors.Join(c29(), c29()) }
func c29() error { return errors.Join(c0(), strconv.ErrSyntax) } // want `leaves reaches strconv.ErrSyntax`

// Judged: a cycle's members share the leaves of the one the walk reached first, in its order, so check, which stops
// at the first leaf it does not trust, names a's leaf for b too.
func Judged(chat string) {
	a := strconv.Quote(chat) // want `check is given strconv.Quote\(chat\)` `check is given strconv.Quote\(chat\)`
	b := strconv.Itoa(len(chat))
	for range chat {
		a, b = b, a
	}
	check(a)
	check(b)
}

// walked's fields are walked from each field, not from an expression that names it: by what each literal and store
// gives it, after, for an exported one, its own name, hidden.
type walked struct {
	why  error
	Note string // want `Note reaches Note, hidden`
}

func walking(chat string) {
	w := walked{why: errors.New(chat)} // want `why reaches errors.New\(chat\)`
	w.Note = strconv.Quote(chat)       // want `Note reaches strconv.Quote\(chat\)`
	_ = w
}

// Switched: a clause's variable is walked from the switch's binding, by what was switched on.
func Switched(chat string) {
	switch clause := any(strconv.Quote(chat)).(type) { // want `clause reaches strconv.Quote\(chat\)`
	case string:
		_ = clause
	}
}
