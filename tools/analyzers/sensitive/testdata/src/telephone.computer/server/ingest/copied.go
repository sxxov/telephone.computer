package ingest

import "telephone.computer/shared/sensitive"

// What a method writes through its receiver, called on a local copy of a receiver or a parameter: the write goes
// where one through the receiver or the parameter would.

type ptrCache struct{ v string }

func (c *ptrCache) set(v string) { c.v = v }

// wrap calls set on a local copy of its receiver.
func (c *ptrCache) wrap(v string) { h := c; h.set(v) }

// fill calls set on a local copy of its parameter.
func fill(c *ptrCache, v string) { h := c; h.set(v) }

// pc is a package variable, which outlives the call.
var pc = &ptrCache{}

func CopiedReceiver(t sensitive.Text) {
	pc.wrap(sensitive.RevealText(t)) // want `a revealed value goes where it may leave`
}

func CopiedParam(t sensitive.Text) {
	fill(pc, sensitive.RevealText(t)) // want `a revealed value goes where it may leave`
}
