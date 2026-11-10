// Package conversions hands what give returns to places that take a value of any type, which Converted finds, and to
// places of one type, which it does not.
package conversions

type T struct{}

func (*T) String() string { return "" }

type stringer interface{ String() string }

func give() *T { return nil }

func take(any)                {}
func show(stringer)           {}
func one(*T)                  {}
func methods[V stringer](V)   {}
func anything[V any](V)       {}
func shaped[V ~*T | ~*int](V) {}

// Explicit: a conversion to an interface converts its operand; one to a type that is no interface does not.
func Explicit() {
	_ = any(give())      // want `converts \*T to any`
	_ = stringer(give()) // want `converts \*T to stringer`
	_ = (*T)(give())     // want `converts to no place of any type`
}

// Implicit: an argument, a declaration's value and an element, each given a place of an interface type.
func Implicit() {
	take(give())            // want `converts \*T to any`
	show(give())            // want `converts \*T to stringer`
	var s stringer = give() // want `converts \*T to stringer`
	_ = []any{give()}       // want `converts \*T to any`
	_ = s
}

// Parameters: a type parameter constrained by methods alone takes a value of any type, as an interface does; one
// constrained by types takes the shape it names.
func Parameters() {
	methods(give())  // want `converts \*T to V`
	anything(give()) // want `converts \*T to V`
	shaped(give())   // want `converts to no place of any type`
}

// Keys: a map's key of an interface type converts what indexes it; one of the value's own type does not.
func Keys(m map[any]bool, typed map[*T]bool) {
	m[give()] = true     // want `converts \*T to any`
	typed[give()] = true // want `converts to no place of any type`
}

// Nowhere: a place of the value's own type, and an operand.
func Nowhere() {
	one(give())       // want `converts to no place of any type`
	var t *T = give() // want `converts to no place of any type`
	_ = give() == nil // want `converts to no place of any type`
	_ = t
}
