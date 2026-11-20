package parts

import (
	"bytes"
	"io"
	"strconv"
	"strings"
	"unicode"
)

// Buffered: a buffer's write methods write into it: Write, WriteByte, WriteRune, WriteString and ReadFrom, through
// a pointer, a parameter, a field and an embedded buffer. Its other methods write nothing into it.
func Buffered(chat string) {
	p := new(bytes.Buffer)
	p.WriteString(strconv.Quote(chat)) // want `check is given strconv.Quote\(chat\)`
	check(p)
	w := new(bytes.Buffer)
	w.Write([]byte(strconv.Quote(chat))) // want `check is given strconv.Quote\(chat\)`
	check(w)
	r := new(strings.Builder)
	r.WriteRune(unicode.ToUpper(0x61)) // want `check is given unicode.ToUpper\(0x61\)`
	check(r)
	f := new(bytes.Buffer)
	f.ReadFrom(strings.NewReader(chat)) // want `check is given strings.NewReader\(chat\)`
	check(f)
	g := new(bytes.Buffer)
	g.Grow(len(chat))
	g.Reset()
	check(g)
	q := new(bytes.Buffer)
	quote(q, chat)
	check(q)
	s := sink{out: new(strings.Builder)}
	s.out.WriteByte(strconv.Quote(chat)[0]) // want `check is given strconv.Quote\(chat\)`
	check(s.out)
	e := &journal{}
	e.WriteString(strconv.Quote(chat)) // want `check is given strconv.Quote\(chat\)`
	check(e)
}

// Held: a buffer held as a value, whose methods take its address, stays tracked through a call of a method that keeps
// no pointer to it, promoted ones too. Bytes hands out its storage, and WriteTo and ReadFrom hand it to an io.Writer's
// Write or an io.Reader's Read, which opens it, so check trusts none of what it holds; lenient follows what it is
// written.
func Held(chat string) {
	var b strings.Builder
	b.WriteString(strconv.Quote(chat)) // want `check is given strconv.Quote\(chat\)` `lenient is given strconv.Quote\(chat\)`
	b.Grow(b.Len())
	_ = b.String()
	check(b)
	lenient(b)
	var j journal
	j.WriteString(strconv.Quote(chat)) // want `check is given strconv.Quote\(chat\)`
	j.Reset()
	check(j)
	var o bytes.Buffer
	o.WriteString(strconv.Quote(chat)) // want `lenient is given strconv.Quote\(chat\)`
	_ = o.Bytes()
	check(o) // want `check is given o`
	lenient(o)
	var t bytes.Buffer
	_, _ = t.WriteTo(io.Discard)
	check(t) // want `check is given t`
	var f bytes.Buffer
	_, _ = f.ReadFrom(strings.NewReader(""))
	check(f) // want `check is given f`
}

// Taken: a buffer whose write method is taken as a value, or called as a method expression, is written what no call
// the index records shows, so check trusts none of what it holds.
func Taken(chat string) {
	p := new(bytes.Buffer)
	write := p.WriteString
	write(strconv.Quote(chat))
	check(p) // want `check is given p`
	m := new(bytes.Buffer)
	(*bytes.Buffer).WriteString(m, strconv.Quote(chat))
	check(m) // want `check is given m`
}

// quote writes into the buffer it is handed, which its caller's argument is given.
func quote(to *bytes.Buffer, chat string) { to.WriteString(strconv.Quote(chat)) } // want `check is given strconv.Quote\(chat\)`

type sink struct{ out *strings.Builder }

type journal struct{ bytes.Buffer }
