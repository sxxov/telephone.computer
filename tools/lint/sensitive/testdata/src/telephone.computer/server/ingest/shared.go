package ingest

import (
	"io"

	"telephone.computer/server/llm"
)

// Shared returns the other content-path package's sentinel, which it made.
func Shared() error { return llm.ErrShared }

// Ran returns the error the other content-path package set in its result, which it checks.
func Ran() error { return llm.ProbeE04("x").Err }

// Outcome returns what its caller set in the other content-path package's field.
func Outcome(o llm.ProbeOutcome) error {
	return o.Err // want `returns an error made outside` `a revealed value goes where it may leave`
}

// Built returns what it set in the other content-path package's field itself.
func Built() error {
	o := llm.ProbeOutcome{Err: io.EOF}
	return o.Err // want `returns an error made outside` `a revealed value goes where it may leave`
}

// Stored returns what it stored in the other content-path package's field.
func Stored() error {
	o := llm.ProbeE04("x")
	o.Err = io.EOF // want `an error made outside server/ingest and server/llm goes where it may leave`
	return o.Err   // want `returns an error made outside` `a revealed value goes where it may leave`
}
