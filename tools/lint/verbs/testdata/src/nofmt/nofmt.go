// Package nofmt imports neither fmt nor errors, whose methods by name its types still implement.
package nofmt

type frame struct{ name string }

func (f frame) String() string { return "at " + f.name }

func (f frame) GoString() string { return "frame{" + f.name + "}" }

type wrapped struct{ err error }

func (w wrapped) Error() string { return "wrapped" }

func (w wrapped) Unwrap() error { return w.err }

func (w wrapped) As(target any) bool { return false }

type joined struct{ errs []error }

func (j joined) Unwrap() []error { return j.errs }

// The name alone is not enough: fmt calls String only with this signature.
func (j joined) String(sep string) string { return sep } // want `String does not begin with a verb`
