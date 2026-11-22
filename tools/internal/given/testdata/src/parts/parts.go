// Package parts gives check and lenient values through writes into parts of variables, a write through a parameter,
// errors.As and the other calls that write into a destination, named results a deferred call may set, methods, a type
// switch, a range, a diamond of calls, a buffer's write methods, and a write through a local that aliases another
// value: a field's map, a copied pointer handed down, a comma-ok's value.
package parts

import (
	"errors"
	"fmt"
	"strconv"
)

func check(any)   {}
func lenient(any) {}
func leaves(any)  {}

// trusted is a leaf the test trusts.
func trusted() error { return nil }

type box struct {
	why   error
	Shown error // exported: another package may set it
}

type couple struct{ first, second error }

// Fields: a field is given each store and literal, by name or by place, and so is the variable stored into; an
// exported field may be given anything.
func Fields(chat string) {
	b := box{why: trusted()}
	b.why = errors.New(chat) // want `check is given errors.New\(chat\)` `check is given errors.New\(chat\)`
	check(b.why)
	check(b)
	check(box{}.Shown) // want `check is given box\{\}.Shown`
	c := couple{trusted(), trusted()}
	check(c.second)
}

type (
	note struct{ why error }
	pair struct{ left, right error }
	cell struct{ held error }
	span struct{ head, tail error }
	duo  struct{ one, two error }
)

// Built: a literal gives each field its element, by name or by place, through an elided & too.
func Built(chat string) {
	n := note{why: errors.New(chat)} // want `check is given errors.New\(chat\)`
	check(n.why)
	p := pair{trusted(), errors.New(chat)}
	check(p.left)                         // the second element is right's
	d := duo{trusted(), errors.New(chat)} // want `check is given errors.New\(chat\)`
	check(d.two)
	q := span{tail: fmt.Errorf("%s", chat)} // want `check is given chat`
	check(q.tail)
	cells := []*cell{{held: fmt.Errorf("%s", chat)}} // want `check is given chat`
	check(cells[0].held)
}

// Indexed: a slice is given what an index store writes, and a map its keys too.
func Indexed(chat string) {
	errs := []error{trusted()}
	errs[0] = errors.New(chat) // want `check is given errors.New\(chat\)`
	check(errs[0])
	keys := map[error]bool{}
	keys[errors.New(chat)] = true // want `check is given errors.New\(chat\)`
	for key := range keys {
		check(key)
	}
}

// Sent: a channel is given what is sent on it.
func Sent(chat string) {
	ch := make(chan error, 1)
	ch <- errors.New(chat) // want `check is given errors.New\(chat\)`
	check(<-ch)
}

// Appended: append writes into its first argument's array, and copy into its first.
func Appended(chat string) {
	var all []error
	all = append(all, trusted())
	_ = append(all[:0], errors.New(chat)) // want `check is given errors.New\(chat\)`
	check(all)
	dst := make([]error, 1)
	copy(dst, []error{errors.New(chat)}) // want `check is given errors.New\(chat\)`
	check(dst)
}

// Written: what set writes through its parameter is given to the variable its caller handed it, which & also opens.
func Written(chat string) {
	var why error
	set(&why, chat)
	check(why) // want `check is given why`
	lenient(why)
}

func set(to *error, chat string) { *to = errors.New(chat) } // want `lenient is given errors.New\(chat\)`

// As: errors.As gives its target what its first argument holds, and opens nothing.
func As(chat string) {
	var target error
	if errors.As(trusted(), &target) {
		check(target)
	}
	var other error
	if errors.As(errors.New(chat), &other) { // want `check is given errors.New\(chat\)`
		check(other)
	}
}

// refusal returns a trusted value, but its deferred literal may set its result after the return.
func refusal() (err error) {
	defer func() {
		if r := recover(); r != nil { // want `check is given recover\(\)`
			err = fmt.Errorf("refused: %v", r)
		}
	}()
	return trusted()
}

func fill(to *error) { *to = trusted() }

// filled hands its result's address to a deferred call, which opens it.
func filled() (err error) { // want `check is given err`
	defer fill(&err)
	return trusted()
}

func (b *box) clear() { b.why = nil }

// reset hands its result to a deferred method with a pointer receiver, which opens it.
func reset() (b box) { // want `check is given b`
	defer b.clear()
	return box{}
}

// logged's deferred literal reads its result, which its return sets.
func logged(chat string) (err error) {
	defer func() { check(err) }()
	return errors.New(chat) // want `check is given errors.New\(chat\)`
}

// counted's deferred literal counts on from what it returns.
func counted() (n int) {
	defer func() {
		n++ // want `check is given n \+ 1`
	}()
	return 0
}

// Late: a named result a deferred call may set after any return.
func Late() {
	check(refusal())
	check(filled())
	lenient(filled())
	check(reset())
	check(counted())
}

func both(chat string) (error, error) { return errors.New(chat), trusted() }

// relayed returns both's results as its own.
func relayed(chat string) (error, error) { return both(chat) }

// spread's variadic parameter is given each of its call's arguments after the first.
func spread(n int, errs ...error) { check(errs) }

// Results: a call's second result is what each return gives as its second; a literal called in place returns what
// its returns give.
func Results(chat string) {
	_, second := both(chat)
	check(second)
	_, relay := relayed(chat)
	check(relay)
	spread(1, trusted(), errors.New(chat)) // want `check is given errors.New\(chat\)`
	check(func() error { return trusted() }())
	check(func() error { return errors.New(chat) }()) // want `check is given errors.New\(chat\)`
}

// Counted: n++ gives n a value made of n, which no constant is.
func Counted(chat string) {
	n := 0
	for range chat {
		n++ // want `check is given n \+ 1`
	}
	check(fmt.Errorf("over %d", n))
}

type refuser interface{ refuse(why error) }

type gate struct{}

type wall struct{}

// refuse, on each type, is given what an interface call of its name gives it; pass, what its calls give it.
func (gate) refuse(why error) { check(why) }
func (wall) refuse(why error) { check(why) }
func (gate) pass(why error)   { check(why) }

// taken is taken as a value, which may be given anything; expressed, called as a method expression, what its calls
// give it.
func (gate) taken(why error)     { check(why) } // want `check is given why`
func (gate) expressed(why error) { check(why) }

// self's receiver may be anything, and again's too, whatever it assigns it.
func (g gate) self() { check(g) } // want `check is given g`

func (g gate) again() {
	g = gate{}
	check(g) // want `check is given g`
}

// Methods calls the methods each way.
func Methods(chat string) {
	var r refuser = gate{}
	r.refuse(errors.New(chat)) // want `check is given errors.New\(chat\)` `check is given errors.New\(chat\)`
	gate{}.pass(trusted())
	f := gate{}.taken // want `taken is taken as a value`
	f(trusted())
	gate.expressed(gate{}, trusted())
	gate{}.self()
	gate{}.again()
	_ = wall{}
}

// Literals: a literal not called in place may be called with anything, whatever it assigns its parameter.
func Literals() func(error) {
	return func(why error) {
		if why == nil {
			why = trusted()
		}
		check(why) // want `check is given why`
	}
}

// Switched: a type switch gives each clause's variable the switched value.
func Switched(chat string) {
	var why any = errors.New(chat) // want `check is given errors.New\(chat\)`
	switch v := why.(type) {
	case error:
		check(v)
	}
}

// Ranged: a range over a slice gives its key an index, which no expression shows, and lenient trusts.
func Ranged(errs []error) {
	for i := range errs {
		check(i) // want `check is given i`
		lenient(i)
	}
}

// Diamond: d0 to d29 each join the next twice; a walk or a fold that did not keep what it decided would take 2^30
// steps.
func Diamond() {
	leaves(d0())
	check(d0())
}

func d0() error  { return errors.Join(d1(), d1()) }
func d1() error  { return errors.Join(d2(), d2()) }
func d2() error  { return errors.Join(d3(), d3()) }
func d3() error  { return errors.Join(d4(), d4()) }
func d4() error  { return errors.Join(d5(), d5()) }
func d5() error  { return errors.Join(d6(), d6()) }
func d6() error  { return errors.Join(d7(), d7()) }
func d7() error  { return errors.Join(d8(), d8()) }
func d8() error  { return errors.Join(d9(), d9()) }
func d9() error  { return errors.Join(d10(), d10()) }
func d10() error { return errors.Join(d11(), d11()) }
func d11() error { return errors.Join(d12(), d12()) }
func d12() error { return errors.Join(d13(), d13()) }
func d13() error { return errors.Join(d14(), d14()) }
func d14() error { return errors.Join(d15(), d15()) }
func d15() error { return errors.Join(d16(), d16()) }
func d16() error { return errors.Join(d17(), d17()) }
func d17() error { return errors.Join(d18(), d18()) }
func d18() error { return errors.Join(d19(), d19()) }
func d19() error { return errors.Join(d20(), d20()) }
func d20() error { return errors.Join(d21(), d21()) }
func d21() error { return errors.Join(d22(), d22()) }
func d22() error { return errors.Join(d23(), d23()) }
func d23() error { return errors.Join(d24(), d24()) }
func d24() error { return errors.Join(d25(), d25()) }
func d25() error { return errors.Join(d26(), d26()) }
func d26() error { return errors.Join(d27(), d27()) }
func d27() error { return errors.Join(d28(), d28()) }
func d28() error { return errors.Join(d29(), d29()) }
func d29() error { return trusted() }

type cache struct{ seen map[string]bool }

// Aliased: a write through a local into what it refers to is one through what the local was given: a field's map, or
// a pointer copied.
func (c *cache) aliased(chat string) {
	m := c.seen
	m[strconv.Quote(chat)] = true // want `check is given strconv.Quote\(chat\)`
	for k := range c.seen {
		check(k)
	}
	c.fill(new(string), chat)
}

func (c *cache) fill(p *string, chat string) {
	q := p
	*q = strconv.Quote(chat) // want `check is given strconv.Quote\(chat\)` `lenient is given strconv.Quote\(chat\)`
	check(*p)
	lenient(*p)
}

type deep struct{ ptr *string }

// Handed: a copied pointer handed down two calls carries what the last writes through it back to what it was copied
// from.
func (d *deep) handed(chat string) {
	q := d.ptr
	d.mid(q, chat)
	check(*d.ptr)
}

func (d *deep) mid(p *string, chat string) { d.inner(p, chat) }

func (d *deep) inner(r *string, chat string) {
	*r = strconv.Quote(chat) // want `check is given strconv.Quote\(chat\)`
}

type nested struct{ outer map[string]map[string]bool }

// Found: a comma-ok's value aliases the element it was read from, as a plain index's does.
func (n *nested) found(k, chat string) {
	if inner, ok := n.outer[k]; ok {
		inner[strconv.Quote(chat)] = true // want `check is given strconv.Quote\(chat\)`
	}
	for _, inner := range n.outer {
		for key := range inner {
			check(key)
		}
	}
}

type nameSet map[string]bool

type strptr string

type registry struct {
	names nameSet
	p     *strptr
}

// add writes through a map receiver, which reaches what it is selected on: no field holds it.
func (s nameSet) add(k string) { s[k] = true }

// fill writes through a pointer receiver that is no struct, which reaches what it is selected on.
func (q *strptr) fill(chat string) { *q = strptr(strconv.Quote(chat)) } // want `check is given strptr\(strconv.Quote\(chat\)\)`

// Receivers: a write through a receiver that is not a struct reaches the value its method is selected on.
func Receivers(chat string) {
	r := registry{names: nameSet{}, p: new(strptr)}
	r.names.add(strconv.Quote(chat)) // want `check is given strconv.Quote\(chat\)`
	for k := range r.names {
		check(k)
	}
	r.p.fill(chat)
	check(*r.p)
}
