// Package uses reaches the refused methods of methods in each way reach finds, and in ways it does not.
package uses

import (
	"fmt"

	"methods"
)

type (
	embeds  struct{ methods.T }
	pointed struct{ *methods.P }
	shadows struct{ methods.T }
	aliased = methods.T
	valuer  interface{ Value() }
	pointer interface{ Pointer() }
)

// Value is shadows' own, which hides the one it embeds.
func (shadows) Value() {}

func generic[V any](V) {}

// Selected: a call, a method value and a method expression, through embedding, an alias and a generic type's
// instance too. A method of the same name that hides the refused one is not it.
func Selected(t methods.T, p *methods.P, g methods.G[int]) {
	t.Value()                // want `selects Value`
	p.Pointer()              // want `selects Pointer`
	embeds{}.Value()         // want `selects Value`
	pointed{p}.Pointer()     // want `selects Pointer`
	embeds{}.T.Value()       // want `selects Value`
	aliased{}.Value()        // want `selects Value`
	value := t.Value         // want `selects Value`
	_ = methods.T.Value      // want `selects Value`
	_ = (*methods.P).Pointer // want `selects Pointer`
	_ = g.Get()              // want `selects Get`
	t.Other()
	shadows{}.Value()
	_ = value
}

// Instantiated: a type argument whose method set or its pointer's has one, which no value shows. P has Pointer, which
// takes a pointer, because the body can take a variable's address.
func Instantiated() {
	_ = generic[methods.T]         // want `instantiates generic with methods.T, which has Value`
	_ = generic[*methods.P]        // want `instantiates generic with \*methods.P, which has Pointer`
	_ = generic[methods.G[string]] // want `instantiates generic with methods.G\[string\], which has Get`
	_ = generic[methods.P]         // want `instantiates generic with methods.P, which has Pointer`
	_ = generic[shadows]
}

// Converted: a value whose method set has one, given to an interface, explicitly or not, as a map's key, or to a type
// parameter. A copy of P has no Pointer.
func Converted(t methods.T, p *methods.P, keys map[any]bool) {
	_ = any(t)               // want `converts methods.T to any, which has Value`
	var v valuer = t         // want `converts methods.T to valuer, which has Value`
	_ = pointer(p)           // want `converts \*methods.P to pointer, which has Pointer`
	_ = fmt.Sprint(embeds{}) // want `converts embeds to any, which has Value`
	keys[t] = true           // want `converts methods.T to any, which has Value`
	generic(t)               // want `converts methods.T to V, which has Value` `instantiates generic with methods.T, which has Value`
	_ = any(*p)
	_ = any(shadows{})
	_ = v
}
