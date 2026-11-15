// Package holds says whether a value of a type is, or holds, a target type: through a pointer's, a slice's, an
// array's, a channel's or a map's elements (scope.Elements), a struct's fields, an interface's embedded types and a
// tuple's parts, and, when asked (Returning), a function's results, at any depth, a named type through its underlying
// type. An analyzer that asks what a value may carry asks it, with its own target, field rule and named-type rule.
package holds

import (
	"go/types"

	"telephone.computer/tools/internal/scope"
)

// Finder finds one analyzer's target in the types values hold, and remembers what it found.
type Finder struct {
	target func(types.Type) bool
	field  func(*types.Var) bool
	named  func(*types.Named) bool
	found  map[types.Type]types.Type
	// results says a function holds what its results hold (Returning).
	results bool
}

// New returns a Finder of the types target reports, which looks into the struct fields field reports and into the
// underlying type of the named types named reports. A named type it does not look into holds a target only if it is
// one.
func New(target func(types.Type) bool, field func(*types.Var) bool, named func(*types.Named) bool) *Finder {
	return &Finder{target: target, field: field, named: named, found: map[types.Type]types.Type{}}
}

// Returning has f look into a function's results too, so a function value holds what it returns, as a dialer holds
// the connection it dials, and returns f. It panics once f has answered anything: f remembers its answers, which
// would then still be the ones that looked into no results.
func (f *Finder) Returning() *Finder {
	if len(f.found) > 0 {
		panic("holds: Returning after the Finder answered")
	}
	f.results = true
	return f
}

// Every is the field rule that looks into every field.
func Every(*types.Var) bool { return true }

// Through is the named-type rule that looks into every named type.
func Through(*types.Named) bool { return true }

// Reflected is the field rule that looks into the fields reflection reaches, as a decoder does: the exported ones,
// and the embedded ones, whose exported fields are promoted.
func Reflected(field *types.Var) bool { return field.Exported() || field.Embedded() }

// In is a target type a value of type t is or holds, or nil. A type that refers to itself holds a target only through
// another of its parts.
func (f *Finder) In(t types.Type) types.Type {
	if found, ok := f.found[t]; ok {
		return found
	}
	held := f.in(t, map[types.Type]bool{})
	f.found[t] = held // the whole walk from t was made, so no part being decided hid a target
	return held
}

// in is In below the type it was asked about, over each type once (seen). It remembers only a target it found: a part
// that came back to a type still being decided may hold a target through it.
func (f *Finder) in(t types.Type, seen map[types.Type]bool) types.Type {
	if found, ok := f.found[t]; ok {
		return found
	}
	if t == nil || seen[t] {
		return nil
	}
	seen[t] = true
	held := f.holds(t, seen)
	if held != nil {
		f.found[t] = held
	}
	return held
}

func (f *Finder) holds(t types.Type, seen map[types.Type]bool) types.Type {
	if f.target(t) {
		return types.Unalias(t)
	}
	if named, ok := types.Unalias(t).(*types.Named); ok && !f.named(named) {
		return nil
	}
	var parts []types.Type
	switch u := types.Unalias(t).Underlying().(type) {
	case *types.Pointer, *types.Slice, *types.Array, *types.Chan, *types.Map:
		parts = scope.Elements(u)
	case *types.Struct:
		for field := range u.Fields() {
			if f.field(field) {
				parts = append(parts, field.Type())
			}
		}
	case *types.Interface:
		for i := range u.NumEmbeddeds() {
			parts = append(parts, u.EmbeddedType(i))
		}
	case *types.Tuple:
		for v := range u.Variables() {
			parts = append(parts, v.Type())
		}
	case *types.Signature:
		if f.results {
			parts = append(parts, u.Results())
		}
	}
	for _, part := range parts {
		if held := f.in(part, seen); held != nil {
			return held
		}
	}
	return nil
}
