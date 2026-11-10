// Package methods is reach's test's methods after T's Value is renamed: a run that reaches it finds no Value to
// refuse.
package methods

type T struct{}

func (T) Worth() {}

type P struct{}

func (*P) Pointer() {}

type G[X any] struct{ x X }

func (g G[X]) Get() X { return g.x }
