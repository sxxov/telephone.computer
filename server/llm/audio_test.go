package llm

import (
	"bytes"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"slices"
	"testing"

	"telephone.computer/shared/sensitive"
)

// A transcription's form carries the file first, then v1's fields in order. Its boundary is random, so a stub cannot
// match the body; the form is read back instead.
func TestTheTranscriptionFormIsV1s(t *testing.T) {
	t.Parallel()
	audio := []byte("OggS\x00voice")
	body, contentType, err := encodeForm([][2]string{{"model", "gpt-transcribe"}, {"response_format", "json"},
		{"languages[]", "en"}, {"languages[]", "zh"}}, "audio.ogg", "audio/ogg", sensitive.NewMedia(audio))
	if err != nil {
		t.Fatal(err)
	}
	mediaType, params, err := mime.ParseMediaType(contentType)
	if err != nil || mediaType != "multipart/form-data" {
		t.Fatalf("content type %q, %v", contentType, err)
	}
	reader := multipart.NewReader(bytes.NewReader(body), params["boundary"])
	var parts []string
	for {
		part, err := reader.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		value, err := io.ReadAll(part)
		if err != nil {
			t.Fatal(err)
		}
		parts = append(parts, part.FormName()+"|"+part.FileName()+"|"+part.Header.Get("Content-Type")+"|"+string(value))
	}
	want := []string{"file|audio.ogg|audio/ogg|OggS\x00voice", "model|||gpt-transcribe", "response_format|||json",
		"languages[]|||en", "languages[]|||zh"}
	if !slices.Equal(parts, want) {
		t.Errorf("parts %q, want %q", parts, want)
	}
}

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
