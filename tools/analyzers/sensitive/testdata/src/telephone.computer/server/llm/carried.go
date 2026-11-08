package llm

// What the package's helpers write into what their exported callers hand them, which the rule carries up to the call
// that leaves: a security review's second round. Each is reported there, but three the rule leaves unfollowed: a
// pointer a call hands back (R06, R10), and the key read back from the request an answer links to (R27).

import (
	"net/http"

	"telephone.computer/shared/sensitive"
)

type r2inner struct{ s string }

type r2 struct {
	st    *r2inner
	cache map[string]bool
	buf   []string
	items []*r2inner
	bytes []byte
	*r2inner
}

// R01 two helpers deep.
func (h *r2) r01a(t sensitive.Text) { h.r01b(t) }
func (h *r2) r01b(t sensitive.Text) { h.st.s = sensitive.RevealText(t) }
func (h *r2) R01(t sensitive.Text)  { h.r01a(t) } // want `a revealed value goes where it may leave`

// R03 the receiver handed to a plain helper.
func r03keep(h *r2, s string)      { h.st.s = s }
func (h *r2) R03(t sensitive.Text) { r03keep(h, sensitive.RevealText(t)) } // want `a revealed value goes where it may leave`

// R04 a local alias of the receiver's map field, in a helper.
func (h *r2) r04(t sensitive.Text) { m := h.cache; m[sensitive.RevealText(t)] = true }
func (h *r2) R04(t sensitive.Text) { h.r04(t) } // want `a revealed value goes where it may leave`

// R05 a slice element of the receiver's field, in a helper.
func (h *r2) r05(t sensitive.Text) { h.buf[0] = sensitive.RevealText(t) }
func (h *r2) R05(t sensitive.Text) { h.r05(t) } // want `a revealed value goes where it may leave`

// R06 a pointer a method hands back, written: not followed.
func (h *r2) slot() *r2inner       { return h.st }
func (h *r2) R06(t sensitive.Text) { e := h.slot(); e.s = sensitive.RevealText(t) }

// R07 a closure in a helper writes the receiver.
func (h *r2) r07(t sensitive.Text) {
	s := sensitive.RevealText(t)
	f := func() { h.st.s = s }
	f()
}
func (h *r2) R07(t sensitive.Text) { h.r07(t) } // want `a revealed value goes where it may leave`

// R08 the receiver through an any, reported where it is written.
func (h *r2) r08(t sensitive.Text) { var x any = h; x.(*r2).st.s = sensitive.RevealText(t) } // want `a revealed value goes where it may leave`
func (h *r2) R08(t sensitive.Text) { h.r08(t) }

// R10 a package variable through a getter: the local is not followed, the getter's result written in place is.
var r10v = &r2inner{}

func r10get() *r2inner      { return r10v }
func R10(t sensitive.Text)  { p := r10get(); p.s = sensitive.RevealText(t) }
func R10b(t sensitive.Text) { r10get().s = sensitive.RevealText(t) } // want `a revealed value goes where it may leave`

// R11 a promoted field of an embedded pointer, in a helper.
func (h *r2) r11(t sensitive.Text) { h.s = sensitive.RevealText(t) }
func (h *r2) R11(t sensitive.Text) { h.r11(t) } // want `a revealed value goes where it may leave`

// R13 a range over the receiver's pointers, in a helper.
func (h *r2) r13(t sensitive.Text) {
	for _, p := range h.items {
		p.s = sensitive.RevealText(t)
	}
}
func (h *r2) R13(t sensitive.Text) { h.r13(t) } // want `a revealed value goes where it may leave`

// R14 copy into the receiver's slice, in a helper.
func (h *r2) r14(t sensitive.Text) { copy(h.bytes, sensitive.RevealText(t)) }
func (h *r2) R14(t sensitive.Text) { h.r14(t) } // want `a revealed value goes where it may leave`

// R27 the key read back from the request the response links to: not followed.
func R27(resp *http.Response) error {
	return &Failure{Code: resp.Request.Header.Get("Authorization")}
}

// CarriedNowhere hands the helpers its own locals, and ranges over its own pointers: not reported.
func CarriedNowhere(t sensitive.Text) sensitive.Text {
	h := &r2{st: &r2inner{}, cache: map[string]bool{}, items: []*r2inner{{}}}
	h.r04(t)
	h.r13(t)
	for _, p := range h.items {
		p.s = sensitive.RevealText(t)
	}
	return sensitive.NewText(h.items[0].s)
}
