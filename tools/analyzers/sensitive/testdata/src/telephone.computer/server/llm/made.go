package llm

// What an error is made of: a conversion, append, a slice and errors.Unwrap of what they are given, recover of a
// panic's value, a function value of the function, and another package's field of what that package set.

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
)

// ErrShared is a sentinel server/ingest returns as it is.
var ErrShared = errors.New("llm: shared")

func Converted() error { return error(errLocal) }

func ConvertedForeign(r io.Reader) error {
	_, err := r.Read(nil)
	return error(err) // want `returns an error made outside`
}

func Appended(r io.Reader) []error {
	_, err := r.Read(nil)
	return append([]error{errLocal}, err) // want `returns an error made outside`
}

func SlicedOut(r io.Reader) []error {
	_, err := r.Read(nil)
	errs := []error{errLocal, err}
	return errs[1:] // want `returns an error made outside`
}

func Recovered() error {
	if err, ok := recover().(error); ok {
		return err // want `returns an error made outside`
	}
	return nil
}

func Unwrapped(r io.Reader) error {
	_, err := r.Read(nil)
	return errors.Unwrap(err) // want `returns an error made outside`
}

func UnwrappedOwn() error { return errors.Unwrap(errLocal) }

// Flagged quotes a bool, a fact.
func Flagged(ok bool) error { return fmt.Errorf("llm: %t", ok) }

// Text is no error, but what any holds may be: a constant is none.
func Text() any { return "llm: text" }

// PathCause returns what another package set in its error's field.
func PathCause(e *fs.PathError) error { return e.Err } // want `returns an error made outside` `a revealed value goes where it may leave`

// PathOf hands another package's error text, which it may quote.
func PathOf(path string) error {
	return &fs.PathError{Op: "open", Path: path, Err: errLocal} // want `returns an error made outside`
}

// PathFixed hands another package's error only constants and the package's own error.
func PathFixed() error { return &fs.PathError{Op: "open", Err: errLocal} }

func KeyedErrors(r io.Reader) map[error]bool {
	_, err := r.Read(nil)
	return map[error]bool{err: true} // want `returns an error made outside`
}

// PathBuilt returns another package's field, which that package's methods may set, though the package made it.
func PathBuilt() error {
	e := &fs.PathError{Err: errLocal}
	return e.Err // want `returns an error made outside`
}

// Indirect calls the package's own function through a variable.
func Indirect() error {
	f := Own
	return f()
}

func IndirectForeign(r io.Reader) error {
	read := io.ReadAll
	_, err := read(r)
	return err // want `returns an error made outside`
}
