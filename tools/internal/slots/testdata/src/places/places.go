// Package places hands what give and pair return to each kind of place, and to what is no place.
package places

type T struct{ n int }

type Box struct {
	Value any
	Count int
}

func give() *T { return nil }

func pair() (*T, error) { return nil, nil }

func take(any)                   {}
func many(int, ...any)           {}
func both(any, error)            {}
func generic[V any](V)           {}
func (T) method(v fmt)           {}
func returned() any              { return give() } // want `fills \*T into any`
func returnedPair() (any, error) { return pair() } // want `fills \*T into any, error into error`

type fmt interface{ String() string }

func (*T) String() string { return "" }

type callback func(any)

// Arguments: each parameter, a variadic one's element, a generic function's own parameter and a function value's.
func Arguments(f callback, ch chan any, s []*T) {
	take(give())          // want `fills \*T into any`
	many(1, give())       // want `fills \*T into any`
	both(pair())          // want `fills \*T into any, error into error`
	generic(give())       // want `fills \*T into V`
	f(give())             // want `fills \*T into any`
	_ = append(s, give()) // want `fills \*T into \*T`
	panic(give())         // want `fills \*T into (any|interface\{\})`
}

// Values: an assignment's, a declaration's, a send's, each by its place, the blank identifier's discarded.
func Values(ch chan any) {
	var a any = give()        // want `fills \*T into any`
	b := give()               // want `fills \*T into \*T`
	a = give()                // want `fills \*T into any`
	_ = give()                // want `fills \*T into _`
	x, err := pair()          // want `fills \*T into \*T, error into error`
	var y, z = give(), give() // want `fills \*T into \*T` `fills \*T into \*T`
	ch <- give()              // want `fills \*T into any`
	_, _, _, _, _, _ = a, b, x, err, y, z
}

// Elements: a struct's field by name and by place, a map's key and value, a slice's and an array's element.
func Elements() {
	_ = Box{Value: give()}           // want `fills \*T into any`
	_ = Box{give(), 1}               // want `fills \*T into any`
	_ = &Box{Value: give()}          // want `fills \*T into any`
	_ = map[*T]any{give(): give()}   // want `fills \*T into \*T` `fills \*T into any`
	_ = []any{give()}                // want `fills \*T into any`
	_ = [1]fmt{give()}               // want `fills \*T into fmt`
	_ = func() any { return give() } // want `fills \*T into any`
}

// Keys: a map's index, written, read and deleted, each by the map's key type.
func Keys(m map[any]bool, typed map[*T]int) {
	m[give()] = true     // want `fills \*T into any`
	_ = m[give()]        // want `fills \*T into any`
	_, _ = typed[give()] // want `fills \*T into \*T`
	delete(m, give())    // want `fills \*T into any`
}

func Constrained[M ~map[any]bool, C ~chan any](m M, ch C) {
	m[give()] = true // want `fills \*T into any`
	ch <- give()     // want `fills \*T into any`
}

// Nowhere: a conversion's operand, an operand, a receiver and a statement.
func Nowhere() {
	_ = any(give())    // want `fills no place`
	_ = give() == nil  // want `fills no place`
	give().method(nil) // want `fills no place`
	give()             // want `fills no place`
}
