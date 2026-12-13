package llm

import (
	"math"
	"unicode/utf8"

	"telephone.computer/shared/sensitive"
)

// MeasureBody is the bytes v takes in a request body. A call's input, and a search's result, travels as a JSON string
// inside the request's JSON, so it is encoded twice and each escape grows twice. A value the encoder refuses, which
// these types never are, sizes past any bound.
func MeasureBody[T ExtractParticipant | ExtractMessage | ExtractPriorMemory | SearchMemory | sensitive.Text](v T) int {
	var wire any
	switch v := any(v).(type) {
	case ExtractParticipant:
		wire = encodeParticipants([]ExtractParticipant{v})[0]
	case ExtractMessage:
		wire = encodeMessages([]ExtractMessage{v})[0]
	case ExtractPriorMemory:
		wire = encodePriors([]ExtractPriorMemory{v})[0]
	case SearchMemory:
		wire = wireSearchMemory{ID: v.Ref, Memory: sensitive.RevealText(v.Memory)}
	case sensitive.Text:
		wire = sensitive.RevealText(v)
	}
	return measureTwice(wire)
}

// Measure is how CutToMeasure counts a text's size, the sum of its runes' sizes.
type Measure int

// CutToMeasure is text cut at a rune so that it measures at most most, and says whether it was cut.
func CutToMeasure(text sensitive.Text, most int, measure Measure) (sensitive.Text, bool) {
	s := sensitive.RevealText(text)
	if measure.measureText(s) <= most {
		return text, false
	}
	size, end := 0, 0
	for i, r := range s {
		size += measure.measureText(string(r))
		if size > most {
			break
		}
		end = i + utf8.RuneLen(r)
	}
	return sensitive.NewText(s[:end]), true
}

// measureTwice is the length of v encoded as JSON, then again as a JSON string.
func measureTwice(v any) int {
	once, err := encode(v)
	if err != nil {
		return math.MaxInt
	}
	again, err := encode(string(once))
	if err != nil {
		return math.MaxInt
	}
	return len(again)
}

func (m Measure) measureText(s string) int {
	switch m {
	case TextBytes:
	case BodyBytes:
		return measureTwice(s) - requestOverhead
	}
	return len(s)
}

// requestOverhead is what measureTwice counts for an empty string: its quotes, encoded twice.
const requestOverhead = len(`"\"\""`)

const (
	// TextBytes counts a text's UTF-8 bytes, as an embedding input's bound does.
	TextBytes Measure = iota
	// BodyBytes counts the bytes a text takes in a request body, its quotes aside: a message's JSON is a string
	// inside JSON, so a quote takes four bytes and a newline three.
	BodyBytes
)
