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
	leaves(errors.Join(why, err, why, fmt.Errorf("refused %d", 3))) // want `leaves reaches err` `leaves reaches "refused %d"` `leaves reaches 3`
}

// Counted: a range's index is a value no expression shows, whose name is a leaf.
func Counted(errs []error) {
	for i := range errs {
		leaves(i) // want `leaves reaches i`
	}
}

// Looped: a cycle of calls adds no leaf, and the fold ends.
func Looped(n int) { leaves(looped(n)) }

func looped(n int) error {
	if n == 0 {
		return strconv.ErrRange // want `leaves reaches strconv.ErrRange`
	}
	return looped(n - 1)
}
