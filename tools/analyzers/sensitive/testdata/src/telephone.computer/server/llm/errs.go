package llm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"

	"telephone.computer/shared/sensitive"
)

// Failure is the package's own error: its text is its own.
type Failure struct {
	Kind  Kind
	Code  string
	cause error
}

type Kind string

const ProviderError Kind = "provider_error"

func (f *Failure) Error() string { return f.Code } // want `a revealed value goes where it may leave`

var errLocal = errors.New("llm: local")

func Decode(data []byte, v any) error {
	return json.Unmarshal(data, v) // want `returns an error made outside server/ingest and server/llm`
}

func DecodeWrapped(data []byte, v any) error {
	return sensitive.WrapErr(json.Unmarshal(data, v))
}

func DecodeLater(data []byte, v any) (int, error) {
	err := json.Unmarshal(data, v)
	if err != nil {
		return 0, err // want `returns an error made outside`
	}
	return len(data), nil
}

func Local() error           { return errLocal }
func Constant() error        { return errors.New("llm: constant") }
func Made(text string) error { return errors.New(text) } // want `returns an error made outside`
func Own() error             { return &Failure{Code: "x"} }
func Calls() error           { return Own() }
func Foreign() error         { return io.EOF } // want `returns an error made outside`
func Done(ctx context.Context) error {
	return ctx.Err() // want `returns an error made outside`
}

func Joined(r io.ReadCloser) (err error) {
	defer func() { err = errors.Join(err, r.Close()) }()
	_, err = io.ReadAll(r)
	return // want `returns an error made outside`
}

func Formatted(n int) error {
	if n > 1 {
		return fmt.Errorf("llm: %d of %w", n, errLocal)
	}
	return fmt.Errorf("llm: %w", io.ErrUnexpectedEOF) // want `returns an error made outside`
}

// FormattedRune quotes a rune, which is text, not a number: its error may hold what it was given.
func FormattedRune(r rune, b byte) error {
	if r > 'a' {
		return fmt.Errorf("llm: %c", r) // want `returns an error made outside`
	}
	return fmt.Errorf("llm: %c", b) // want `returns an error made outside`
}

// Passed returns what its caller gives it: an exported function's caller is outside.
func Passed(err error) error {
	return err // want `returns an error made outside`
}

// first returns one of its arguments: clean, since every call passes clean errors.
func first(errs ...error) error { return errs[0] }

func Both() error { return first(errLocal, Own()) }

// kept returns its argument, and one call passes a foreign error.
func kept(err error) error {
	return err // want `returns an error made outside`
}

func Kept(r io.Reader) error {
	_, err := r.Read(nil)
	if err != nil {
		return kept(err)
	}
	return kept(errLocal)
}

// retried returns what its function returns: function literals, whose own returns are checked.
func retried(do func() error) error { return do() }

func Retried(r io.Reader) error {
	return retried(func() error {
		_, err := r.Read(nil)
		return err // want `returns an error made outside`
	})
}

// wrapped takes a foreign error and returns its own.
func wrapped(err error) error { return &Failure{Code: "wrapped", cause: sensitive.WrapErr(err)} }

func Wrapped(r io.Reader) error {
	_, err := r.Read(nil)
	return wrapped(err)
}

// Callback is a caller's function: what it returns is foreign.
type Callback func() error

func Call(cb Callback) error {
	return cb() // want `returns an error made outside`
}

func CallWrapped(cb Callback) error { return sensitive.WrapErr(cb()) }

func Tuple(data []byte) (int, error) {
	return DecodeLater(data, nil)
}

func ForeignTuple(r io.Reader) (int, error) {
	return r.Read(nil) // want `returns an error made outside`
}

var hook = kept // kept used as a value: its arguments are unknown

func Hooked() error { return hook(errLocal) }

// A function literal handed to another package returns to that package's code, which may need its error as it is.
func Client(c *http.Client) *http.Client {
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

// What the other package hands back is foreign where it is received.
func Once() error {
	once := sync.OnceValue(func() error { return io.EOF })
	return once() // want `returns an error made outside`
}
