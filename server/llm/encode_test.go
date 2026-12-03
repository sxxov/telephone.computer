package llm

import (
	"bytes"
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
