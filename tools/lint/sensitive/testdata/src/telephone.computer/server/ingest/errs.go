package ingest

import (
	"io"

	"telephone.computer/server/llm"
)

// What the other content-path package returns is its own, already checked there.
func Extract() error { return llm.Own() }

func Failed() error { return &llm.Failure{Code: "x"} }

func Read(r io.Reader) error {
	_, err := r.Read(nil)
	return err // want `returns an error made outside server/ingest and server/llm`
}
