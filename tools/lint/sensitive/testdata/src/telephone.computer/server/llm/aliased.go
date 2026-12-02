package llm

// What the package's helpers write, through an alias or a range, into what their exported callers hand them, which the
// rule carries up to the call that leaves: a security review's third round. Each is reported there.

import "telephone.computer/shared/sensitive"

type r3 struct {
	st    *r2inner
	byKey map[string]*r2inner
	in    r2inner
	vals  []r2inner
	arr   [2]*r2inner
}

// Q01 an alias of an alias of the receiver's field, in a helper.
func (h *r3) q01(t sensitive.Text) { a := h.st; b := a; b.s = sensitive.RevealText(t) }
func (h *r3) Q01(t sensitive.Text) { h.q01(t) } // want `a revealed value goes where it may leave`

// Q02 a range over the receiver's map of pointers, in a helper.
func (h *r3) q02(t sensitive.Text) {
	for _, p := range h.byKey {
		p.s = sensitive.RevealText(t)
	}
}
func (h *r3) Q02(t sensitive.Text) { h.q02(t) } // want `a revealed value goes where it may leave`

// Q03 a local from an index of the receiver's map, in a helper.
func (h *r3) q03(t sensitive.Text) { p := h.byKey["last"]; p.s = sensitive.RevealText(t) }
func (h *r3) Q03(t sensitive.Text) { h.q03(t) } // want `a revealed value goes where it may leave`

// Q04 the address of the receiver's value field, in a helper.
func (h *r3) q04(t sensitive.Text) { p := &h.in; p.s = sensitive.RevealText(t) }
func (h *r3) Q04(t sensitive.Text) { h.q04(t) } // want `a revealed value goes where it may leave`

// Q05 an indexed range over the receiver's values, in a helper.
func (h *r3) q05(t sensitive.Text) {
	for i := range h.vals {
		h.vals[i].s = sensitive.RevealText(t)
	}
}
func (h *r3) Q05(t sensitive.Text) { h.q05(t) } // want `a revealed value goes where it may leave`

// Q06 a range over the receiver's array of pointers, in a helper.
func (h *r3) q06(t sensitive.Text) {
	for _, p := range h.arr {
		p.s = sensitive.RevealText(t)
	}
}
func (h *r3) Q06(t sensitive.Text) { h.q06(t) } // want `a revealed value goes where it may leave`

// Q07 an alias of a parameter, written two calls below the exported function whose parameter it is.
func q07b(p *r2inner, s string)        { a := p; a.s = s }
func q07a(p *r2inner, s string)        { q07b(p, s) }
func Q07(p *r2inner, t sensitive.Text) { q07a(p, sensitive.RevealText(t)) } // want `a revealed value goes where it may leave`

// Q08 an alias of the receiver's field assigned after its declaration, in a helper.
func (h *r3) q08(t sensitive.Text) {
	var p *r2inner
	p = h.st
	p.s = sensitive.RevealText(t)
}
func (h *r3) Q08(t sensitive.Text) { h.q08(t) } // want `a revealed value goes where it may leave`
