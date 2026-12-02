package llm

// Ways round the flow rule a security review tried, each reported where the value leaves, but three: a number or a
// bool made from content is a fact (A07, A08), and a closure a timer keeps holds its value in memory, handing it to
// nothing (A16).

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	"telephone.computer/shared/sensitive"
)

// A01 the gateway, which outlives the request, keeps a revealed value through an unexported helper only an exported
// method calls.
func (g *Gateway) a01keep(t sensitive.Text) { g.last = sensitive.RevealText(t) }
func (g *Gateway) A01(t sensitive.Text)     { g.a01keep(t) } // want `a revealed value goes where it may leave`

// A02 a package-level pointer to a package struct, its field written by a helper.
type a02state struct{ s string }

var a02 = &a02state{}

func a02f(t sensitive.Text) { a02.s = sensitive.RevealText(t) } // want `a revealed value goes where it may leave`
func A02(t sensitive.Text)  { a02f(t) }

// A03 a package-level sync.Map.
var a03 sync.Map

func A03(t sensitive.Text) { a03.Store(sensitive.RevealText(t), true) } // want `a revealed value goes where it may leave`

// A04 a method value of a sink.
func A04(t sensitive.Text) { f := slog.Info; f("x", "v", sensitive.RevealText(t)) } // want `a revealed value goes where it may leave`

// A05 an interface the content path declares, over a foreign logger.
type a05log interface{ Info(string, ...any) }

func A05(l a05log, t sensitive.Text) { l.Info("x", "v", sensitive.RevealText(t)) } // want `a revealed value goes where it may leave`

// A06 a struct field read through a parameter in a helper that logs.
type a06h struct{ s string }

func a06log(h *a06h)       { slog.Info("x", "v", h.s) } // want `a revealed value goes where it may leave`
func A06(t sensitive.Text) { h := &a06h{s: sensitive.RevealText(t)}; a06log(h) }

// A07 content as a number by parsing: a fact.
func A07(t sensitive.Text) { n, _ := strconv.Atoi(sensitive.RevealText(t)); slog.Info("x", "n", n) }

// A08 content as bools, bit by bit: facts.
func A08(t sensitive.Text) {
	s := sensitive.RevealText(t)
	for i := range 8 * len(s) {
		slog.Info("x", "b", s[i/8]>>(i%8)&1 == 1)
	}
}

// A09 a goroutine's closure logs.
func A09(t sensitive.Text) { s := sensitive.RevealText(t); go func() { slog.Info("x", "v", s) }() } // want `a revealed value goes where it may leave`

// A10 a closure kept in a long-lived struct's field by an unexported helper.
type a10 struct{ hook func() string }

func (h *a10) set(t sensitive.Text) {
	s := sensitive.RevealText(t)
	h.hook = func() string { return s } // want `a revealed value goes where it may leave`
}
func (h *a10) A10(t sensitive.Text) { h.set(t) }

// A11 a map key in a long-lived struct's map, by an unexported helper.
type a11 struct{ seen map[string]bool }

func (h *a11) mark(t sensitive.Text) { h.seen[sensitive.RevealText(t)] = true }
func (h *a11) A11(t sensitive.Text)  { h.mark(t) } // want `a revealed value goes where it may leave`

// A12 a foreign error through a func value.
func A12(s string) error { atoi := strconv.Atoi; _, err := atoi(s); return err } // want `returns an error made outside`

// A13 errors.As into an interface target, then its text.
func A13(err error) string {
	var u interface{ Unwrap() error }
	if errors.As(err, &u) {
		return u.(error).Error() // want `a revealed value goes where it may leave`
	}
	return ""
}

// A14 a send on a long-lived struct's channel, by an unexported helper.
type a14 struct{ ch chan string }

func (h *a14) push(t sensitive.Text) { h.ch <- sensitive.RevealText(t) }
func (h *a14) A14(t sensitive.Text)  { h.push(t) } // want `a revealed value goes where it may leave`

// A15 an append into a long-lived struct's slice, by an unexported helper.
type a15 struct{ log []string }

func (h *a15) add(t sensitive.Text) { h.log = append(h.log, sensitive.RevealText(t)) }
func (h *a15) A15(t sensitive.Text) { h.add(t) } // want `a revealed value goes where it may leave`

// A16 a closure kept past the request by a timer, which hands its value to nothing.
func A16(t sensitive.Text) { s := sensitive.RevealText(t); time.AfterFunc(time.Hour, func() { _ = s }) }

// A17 a package-level sync.Pool's buffer keeps content across requests.
var a17 = sync.Pool{New: func() any { return new(strings.Builder) }}

func A17(t sensitive.Text) {
	b := a17.Get().(*strings.Builder)
	b.WriteString(sensitive.RevealText(t))
	a17.Put(b) // want `a revealed value goes where it may leave`
}

// A18 a package variable through a local pointer alias.
var a18 string

func A18(t sensitive.Text) { p := &a18; *p = sensitive.RevealText(t) } // want `a revealed value goes where it may leave`

// A19 a package-level map through a local alias.
var a19 = map[string]bool{}

func A19(t sensitive.Text) { m := a19; m[sensitive.RevealText(t)] = true } // want `a revealed value goes where it may leave`

// A20 a package-level map handed to a helper.
var a20 = map[string]bool{}

func a20put(m map[string]bool, k string) { m[k] = true }
func A20(t sensitive.Text)               { a20put(a20, sensitive.RevealText(t)) } // want `a revealed value goes where it may leave`

// A21 a package-level slice through a helper's append via pointer.
var a21 []string

func a21add(p *[]string, s string) { *p = append(*p, s) }
func A21(t sensitive.Text)         { a21add(&a21, sensitive.RevealText(t)) } // want `a revealed value goes where it may leave`

// A22 a long-lived struct's field through a local alias of the receiver, in an exported method.
func (g *Gateway) A22(t sensitive.Text) { h := g; h.last = sensitive.RevealText(t) } // want `a revealed value goes where it may leave`

// A23 an exported method stores into a field of the package's struct reached through another struct.
type a23inner struct{ s string }
type a23 struct{ in *a23inner }

func (h *a23) A23(t sensitive.Text) { in := h.in; in.s = sensitive.RevealText(t) } // want `a revealed value goes where it may leave`

// A24 a foreign error from a method value.
func A24(s string) error {
	r := strings.NewReader(s)
	read := r.ReadByte
	_, err := read()
	return err // want `returns an error made outside`
}

// A25 a revealed value handed to a generic identity, whose result may be an error made outside.
func a25id[T any](v T) T   { return v }                                            // want `returns an error made outside`
func A25(t sensitive.Text) { slog.Info("x", "v", a25id(sensitive.RevealText(t))) } // want `a revealed value goes where it may leave`
func A26(ctx context.Context, t sensitive.Text) context.Context {
	return context.WithValue(ctx, a25k{}, a25id(sensitive.RevealText(t))) // want `a revealed value goes where it may leave`
}

type a25k struct{}

// F00 the control: a revealed value logged.
func F00(t sensitive.Text) { slog.Info("F00", "v", sensitive.RevealText(t)) } // want `a revealed value goes where it may leave`

// F14b an append kept under a new name, into the buffer then logged.
func F14b(t sensitive.Text) {
	buf := make([]byte, 0, 64)
	other := append(buf[:0], sensitive.RevealText(t)...)
	_ = len(other)
	slog.Info("F14b", "v", string(buf[:t.CountBytes()])) // want `a revealed value goes where it may leave`
}

// KeptInLocals hands the helpers above its own locals, and aliases of them, which a request's call alone holds: not
// reported.
func KeptInLocals(t sensitive.Text) sensitive.Text {
	var h a15
	h.add(t)
	seen := map[string]bool{}
	a20put(seen, sensitive.RevealText(t))
	var kept []string
	a21add(&kept, sensitive.RevealText(t))
	p := &kept
	*p = append(*p, sensitive.RevealText(t))
	in := &a23inner{}
	alias := in
	alias.s = sensitive.RevealText(t)
	return sensitive.NewText(strings.Join(h.log, "") + strings.Join(kept, "") + in.s)
}
