package llm

// What a function writes through a parameter reaches its callers. A function whose callers are unknown (exported, or
// taken as a value) is reported where it writes a foreign error; one the package only calls hands what it writes to
// each call's argument, which is followed in turn. A variable whose address is taken may be given anything.

import (
	"encoding/json"
	"io"
)

type errorField struct{ Err error }

func storeForeignError() {
	var dst errorField
	dst.Err = io.EOF // want `an error made outside server/ingest and server/llm goes where it may leave`
}

func (dst *errorField) StoreForeignError() {
	alias := dst
	alias.Err = io.EOF // want `an error made outside server/ingest and server/llm goes where it may leave`
}

func SetPointer(errp *error, r io.Reader) {
	_, err := r.Read(nil)
	*errp = err // want `hands its caller, through a parameter, an error made outside server/ingest and server/llm`
}

func SetSlice(errs []error, r io.Reader) {
	_, err := r.Read(nil)
	errs[0] = err // want `hands its caller, through a parameter`
}

func SetMap(errs map[string]error, seen map[error]bool, r io.Reader) {
	_, err := r.Read(nil)
	errs["read"] = err // want `hands its caller, through a parameter`
	seen[err] = true   // want `hands its caller, through a parameter`
}

func SetChannel(errs chan<- error, r io.Reader) {
	_, err := r.Read(nil)
	errs <- err // want `hands its caller, through a parameter`
}

// SetOwn writes only the package's own errors.
func SetOwn(errp *error, errs []error) {
	*errp = errLocal
	errs[0] = Own()
}

// setValued is taken as a value: its callers are unknown.
func setValued(errs []error, r io.Reader) {
	_, err := r.Read(nil)
	errs[0] = err // want `hands its caller, through a parameter`
}

var setter = setValued

// setLiteral is a function literal no call is made of in place: its callers are unknown.
var setLiteral = func(errs []error, r io.Reader) {
	_, err := r.Read(nil)
	errs[0] = err // want `hands its caller, through a parameter`
}

// The package only calls these, so what they write is followed from each call's argument.

func setPointer(errp *error, r io.Reader) {
	_, err := r.Read(nil)
	*errp = err
}

func setSlice(errs []error, r io.Reader) {
	_, err := r.Read(nil)
	errs[0] = err
}

func setMap(errs map[string]error, r io.Reader) {
	_, err := r.Read(nil)
	errs["read"] = err
}

func setChannel(errs chan<- error, r io.Reader) {
	_, err := r.Read(nil)
	errs <- err
}

func setOwn(errs []error) { errs[0] = errLocal }

func Pointed(r io.Reader) error {
	errp := new(error)
	setPointer(errp, r)
	return *errp // want `returns an error made outside`
}

func Sliced(r io.Reader) error {
	errs := make([]error, 1)
	setSlice(errs, r)
	return errs[0] // want `returns an error made outside`
}

func Filled(r io.Reader) error {
	errs := map[string]error{}
	setMap(errs, r)
	return errs["read"] // want `returns an error made outside`
}

func Channeled(r io.Reader) error {
	errs := make(chan error, 1)
	setChannel(errs, r)
	return <-errs // want `returns an error made outside`
}

func Owned() error {
	errs := make([]error, 1)
	setOwn(errs)
	return errs[0]
}

// Unmarshaled hands err's address to another package's function, which may write any error there.
func Unmarshaled(data []byte) error {
	err := errLocal
	if json.Unmarshal(data, &err) != nil {
		return errLocal
	}
	return err // want `returns an error made outside`
}

// Unaddressed keeps err to itself.
func Unaddressed(data []byte) error {
	err := errLocal
	if json.Valid(data) {
		return errLocal
	}
	return err
}
