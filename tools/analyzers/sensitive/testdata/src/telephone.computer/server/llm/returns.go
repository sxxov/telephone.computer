package llm

// What an exported function's return hands back that no value it names was given in plain sight: a value of a type
// whose field the package gave a revealed value, a field of a struct the package only decoded into, what the
// package's own call gave an exported function's parameter, and what a JSON encoder wrote into a buffer.

import (
	"bytes"
	"encoding/json"

	"telephone.computer/shared/sensitive"
)

type held struct{ text string }

func (h *held) keep(t sensitive.Text) { h.text = sensitive.RevealText(t) }

// Whole hands back its receiver, whose type's field holds a revealed value.
func (h held) Whole() held { return h } // want `a revealed value goes where it may leave`

type decoded struct{ Text string }

func decodedFrom(t sensitive.Text) decoded {
	var d decoded
	_ = json.Unmarshal([]byte(sensitive.RevealText(t)), &d)
	return d
}

// First hands back a field of a struct the package only decoded into.
func (d decoded) First() string { return d.Text } // want `a revealed value goes where it may leave`

// Echo hands back what the package's own call gave it.
func Echo(s string) string { return s } // want `a revealed value goes where it may leave`

func echoed(t sensitive.Text) int {
	return len(Echo(sensitive.RevealText(t))) // want `a revealed value goes where it may leave`
}

// EncodedText hands back what a JSON encoder wrote into its buffer.
func EncodedText(t sensitive.Text) string {
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	if enc.Encode(sensitive.RevealText(t)) != nil {
		return ""
	}
	return out.String() // want `a revealed value goes where it may leave`
}
