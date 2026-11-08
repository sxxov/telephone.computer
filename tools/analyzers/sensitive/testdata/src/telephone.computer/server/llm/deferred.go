package llm

// A deferred call may set a named result after any return: one a function literal assigns, or one whose address the
// function hands out.

import "io"

func Closed(r io.ReadCloser) (err error) {
	defer func() { err = r.Close() }()
	return nil // want `returns an error made outside`
}

func ClosedInto(r io.ReadCloser) (err error) {
	defer closeInto(&err, r)
	return errLocal // want `returns an error made outside`
}

func closeInto(errp *error, r io.Closer) { *errp = r.Close() }

// ClosedOwn sets only the package's own error after its return.
func ClosedOwn() (err error) {
	defer func() { err = errLocal }()
	return nil
}
