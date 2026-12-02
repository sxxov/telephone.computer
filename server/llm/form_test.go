package llm

import (
	"bytes"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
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

// The gateway's transport, which its callers' clients carry (boundary refuses a client without one), takes no
// proxy from the environment; and the caller's client is left as it was.
func TestTheGatewayNeverSendsThroughAProxyFromTheEnvironment(t *testing.T) {
	t.Parallel()
	if own := NewTransport(); own.Proxy != nil {
		t.Errorf("the gateway's transport %#v takes a proxy", own)
	}
	given := NewTransport()
	caller := &http.Client{Transport: given}
	if New(caller, sensitive.NewSecret("key"), nil).client.Transport != given || caller.CheckRedirect != nil {
		t.Errorf("caller's client %+v: want its transport kept, and the client left as it was", caller)
	}
}

// A text is cut by its measure, never inside a rune. In a request body its JSON is a string inside JSON, so a quote
// takes four bytes, a newline three and a CJK character its three; as text, each rune takes its UTF-8 bytes.
func TestCutCountsEachRuneByItsMeasure(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		text, want string
		most       int
		measure    Measure
	}{
		"a text that fits the body":          {`a"b`, `a"b`, 6, BodyBytes},
		"a quote takes four of the body":     {`a"b`, `a"`, 5, BodyBytes},
		"a newline takes three of the body":  {"a\nbc", "a\nb", 5, BodyBytes},
		"a CJK character, three of the body": {"明天见", "明天", 8, BodyBytes},
		"a quote takes one of the text":      {`a"b`, `a"b`, 3, TextBytes},
		"a CJK character, three of the text": {"明天见", "明", 5, TextBytes},
		"a text that fits":                   {"明天", "明天", 6, TextBytes},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, cut := CutToMeasure(sensitive.NewText(tc.text), tc.most, tc.measure)
			if sensitive.RevealText(got) != tc.want || cut != (tc.text != tc.want) {
				t.Errorf("Cut(%q, %d, %v) = %q, %v; want %q", tc.text, tc.most, tc.measure, sensitive.RevealText(got), cut,
					tc.want)
			}
		})
	}
}
