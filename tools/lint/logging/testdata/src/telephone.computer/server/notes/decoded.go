package notes

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"maps"

	"connectrpc.com/connect"

	"telephone.computer/shared/logging"
)

type job struct{ Kind logging.Name }

type jobs struct{ Pending []*job }

// unexported's kind is unexported, which no decoder writes.
type unexported struct{ kind logging.Name }

// promoted embeds an unexported struct, whose exported fields a decoder writes as its own.
type promoted struct{ job }

// chain refers to itself, which holds no Name however deep a walk goes.
type chain struct {
	Next  *chain
	Count int
}

// Decoded hands a decoder and a scanner what they write into: a Name, a Spec or a record made from what they read.
func Decoded(payload []byte, id string, names map[logging.Name]int) {
	var n logging.Name
	_ = json.Unmarshal(payload, &n) // want `converts \*logging.Name, which holds a logging.Name, to any`
	var j job
	_ = json.Unmarshal(payload, &j) // want `converts \*notes.job, which holds a logging.Name, to any`
	var all jobs
	_ = json.Unmarshal(payload, &all) // want `converts \*notes.jobs, which holds a logging.Name`
	_, _ = fmt.Sscan(id, &n)          // want `converts \*logging.Name, which holds a logging.Name, to any`
	var spec connect.Spec
	_ = json.Unmarshal(payload, &spec) // want `converts \*connect.Spec, which holds a connect.Spec, to any`
	var rec slog.Record
	_ = json.Unmarshal(payload, &rec) // want `converts \*slog.Record, which holds a slog.Record, to any`
	var w wrapped
	_ = json.Unmarshal(payload, &w)     // want `converts \*notes.wrapped, which holds a connect.Spec`
	_ = json.Unmarshal(payload, &names) // want `converts \*map\[logging.Name\]int, which holds a logging.Name`
	var p promoted
	_ = json.Unmarshal(payload, &p) // want `converts \*notes.promoted, which holds a logging.Name`
	var c chain
	_ = json.Unmarshal(payload, &c)
}

type sink interface{ Fill(any) }

// Converted converts the same to an interface in each other way the language does.
func Converted(s sink, n logging.Name, names map[logging.Name]int, recs []slog.Record, out chan<- any) any {
	var held any = &n // want `converts \*logging.Name, which holds a logging.Name, to any`
	held = names      // want `converts map\[logging.Name\]int, which holds a logging.Name, to any`
	s.Fill(recs)      // want `converts \[\]slog.Record, which holds a slog.Record, to any`
	_ = any(&n)       // want `converts \*logging.Name, which holds a logging.Name, to any`
	_ = []any{&n}     // want `converts \*logging.Name, which holds a logging.Name, to any`
	_ = [1]any{&n}    // want `converts \*logging.Name, which holds a logging.Name, to any`
	_ = map[any]any{
		&n: 1,  // want `converts \*logging.Name, which holds a logging.Name, to any`
		1:  &n, // want `converts \*logging.Name, which holds a logging.Name, to any`
	}
	_ = struct{ V any }{V: &n} // want `converts \*logging.Name, which holds a logging.Name, to any`
	_ = struct{ V any }{&n}    // want `converts \*logging.Name, which holds a logging.Name, to any`
	_ = map[string]fmt.Stringer{"n": stringer{&n}}
	_ = job{Kind: n}
	out <- &n // want `converts \*logging.Name, which holds a logging.Name, to any`
	_ = held
	_ = func() any {
		return &n // want `converts \*logging.Name, which holds a logging.Name, to any`
	}()
	return &recs[0] // want `converts \*slog.Record, which holds a slog.Record, to any`
}

// decoder is a function type, which a decoder may be.
type decoder func(any) error

// decode is generic: its type parameter takes any value, which it may hand a decoder.
func decode[T any](v T) error { return nil }

func pointed() (*logging.Name, error) { return nil, nil }

func both(any, error) {}

// Reached converts through a function type, a generic function's own parameter and each of a call's results; a type
// parameter constrained by a type, as maps.Clone's is, takes only that shape.
func Reached(d decoder, n logging.Name, names map[logging.Name]int) (any, error) {
	_ = maps.Clone(names)
	_ = d(&n)        // want `converts \*logging.Name, which holds a logging.Name, to any`
	_ = decode(&n)   // want `converts \*logging.Name, which holds a logging.Name, to T`
	both(pointed())  // want `converts \*logging.Name, which holds a logging.Name, to any`
	return pointed() // want `converts \*logging.Name, which holds a logging.Name, to any`
}

// decodeInto is generic over what it fills: each term of its constraint's type set is what a decoder may be given.
func decodeInto[P *logging.Name](b []byte, p P) {
	_ = json.Unmarshal(b, p) // want `converts P, which holds a logging.Name, to any`
}

// decodeEither may be given a pointer to a string, or to a Name.
func decodeEither[P *string | *logging.Name](b []byte, p P) {
	_ = json.Unmarshal(b, p) // want `converts P, which holds a logging.Name, to any`
}

// decodeEmbedded's constraint embeds one that names the Name.
func decodeEmbedded[P interface{ named }](b []byte, p P) {
	_ = json.Unmarshal(b, p) // want `converts P, which holds a logging.Name, to any`
}

type named interface{ ~*logging.Name }

// decodeText is given only a pointer to a string.
func decodeText[P *string](b []byte, p P) { _ = json.Unmarshal(b, p) }

type stringer struct{ n *logging.Name }

func (s stringer) String() string { return string(*s.n) }

// Read converts what is only read: values, a struct whose Name no decoder reaches, and a request whose Spec is
// unexported.
func Read(
	logger *slog.Logger, n logging.Name, spec connect.Spec, q unexported, req *connect.Request[string],
) connect.AnyRequest {
	logger.Info("ran", "name", n, "spec", spec, "kind", any(q.kind))
	_ = json.Unmarshal(nil, &q)
	_ = fmt.Sprint(&n == nil)
	return req
}
