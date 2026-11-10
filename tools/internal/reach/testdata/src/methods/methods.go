// Package methods declares the methods reach's test refuses: T's Value, which takes a value; P's Pointer, which takes
// a pointer; and G's Get, a generic type's. No rule refuses Other.
package methods

type T struct{}

func (T) Value() {}

func (T) Other() {}

type P struct{}

func (*P) Pointer() {}

type G[X any] struct{ x X }

func (g G[X]) Get() X { return g.x }
