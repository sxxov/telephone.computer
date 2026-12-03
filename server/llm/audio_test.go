package llm

import (
	"errors"
	"testing"
)

func TestTranscriptsAndTheirCost(t *testing.T) {
	t.Parallel()
	const reservedCost = 4_500
	for name, tc := range map[string]struct {
		body  string
		text  string
		usage costUsage
		code  string
	}{
		"billed by duration": {body: `{"text":" hi ","usage":{"type":"duration","seconds":30}}`, text: "hi",
			usage: costUsage{known: true, cost: 2_250}},
		"billed by tokens, priced by the audio's length": {
			body: `{"text":"hi","usage":{"type":"tokens","input_tokens":5,"output_tokens":2,"total_tokens":7}}`,
			text: "hi", usage: costUsage{known: true, input: 5, output: 2, cost: 750}},
		"tokens that do not add up": {
			body: `{"text":"hi","usage":{"type":"tokens","input_tokens":5,"output_tokens":2,"total_tokens":9}}`,
			text: "hi", usage: costUsage{cost: reservedCost}},
		"no usage":   {body: `{"text":"hi"}`, text: "hi", usage: costUsage{cost: reservedCost}},
		"no text":    {body: `{"usage":{"type":"duration","seconds":3}}`, usage: costUsage{cost: reservedCost}, code: "envelope"},
		"blank text": {body: `{"text":"  "}`, usage: costUsage{cost: reservedCost}, code: "text"},
		"not JSON":   {body: `hi`, usage: costUsage{cost: reservedCost}, code: "envelope"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			text, spent, err := readTranscript([]byte(tc.body), 10, reservedCost)
			code := ""
			if f := (*Failure)(nil); errors.As(err, &f) {
				code = f.Code
			}
			if text != tc.text || spent != tc.usage || code != tc.code || (err == nil) != (tc.code == "") {
				t.Errorf("readTranscript = %q, %+v, %v; want %q, %+v, code %q", text, spent, err, tc.text, tc.usage, tc.code)
			}
		})
	}
}
