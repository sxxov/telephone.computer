package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	"telephone.computer/shared/sensitive"
)

// Media to text (RFC §7.5 step 2), ported from v1's vision.ts and transcription.ts: an image's printed text through
// describe_media, a voice note's words through transcription. The bytes go to OpenAI as they came, unparsed (RFC
// §7.4); only an image's first bytes are matched against its claimed type.

// ImageBytesMax bounds one image: its base64 stays inside the window's media buffer.
const ImageBytesMax = 12 << 20

// imageMagic is how each image type the model takes starts; webp's RIFF header holds WEBP at offset 8.
var imageMagic = []struct {
	mediaType string
	prefix    []byte
	at        int
}{
	{"image/png", []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, 0},
	{"image/jpeg", []byte{0xff, 0xd8, 0xff}, 0},
	{"image/gif", []byte("GIF87a"), 0},
	{"image/gif", []byte("GIF89a"), 0},
	{"image/webp", []byte("WEBP"), 8},
}

// imageType is the image type media starts like, or "" for none the model takes.
func imageType(media sensitive.Media) string {
	data := sensitive.RevealMedia(media)
	for _, magic := range imageMagic {
		if len(data) >= magic.at+len(magic.prefix) && bytes.Equal(data[magic.at:magic.at+len(magic.prefix)], magic.prefix) &&
			(magic.mediaType != "image/webp" || bytes.HasPrefix(data, []byte("RIFF"))) {
			return magic.mediaType
		}
	}
	return ""
}

// Image is one image for describe_media.
type Image struct {
	Type  string
	Bytes sensitive.Media
}

// MediaTask is the task that reads an attachment of mediaType: DescribeMedia for an image whose bytes start like its
// type, within ImageBytesMax; Transcribe for audio of a type transcription takes, within AudioBytesMax and
// AudioSecondsMax, seconds being its length as the device reported it or 0 when unknown; or "" for media no model
// reads. Describe and Transcribe take only media it routes to them.
func MediaTask(mediaType string, media sensitive.Media, seconds float64) Task {
	if media.Len() == 0 {
		return ""
	}
	if image := imageType(media); image != "" && image == mediaType && media.Len() <= ImageBytesMax {
		return DescribeMedia
	}
	if audioFile(mediaType) != "" && media.Len() <= AudioBytesMax && seconds >= 0 && seconds <= AudioSecondsMax {
		return Transcribe
	}
	return ""
}

// Describe returns the printed text an image shows; MediaTask routes the image to it.
func (g *Gateway) Describe(ctx context.Context, call Call, image Image) (sensitive.Text, error) {
	var out string
	err := g.structured(ctx, call, DescribeMedia, wireDescribe(image), func(answer []byte) bool {
		var ok bool
		out, ok = parseText(answer)
		return ok
	})
	return sensitive.NewText(out), err
}

// audioFile is the file name transcription expects for an audio type it takes, or ""; Ogg carries WhatsApp's Opus
// voice notes.
func audioFile(mediaType string) string {
	switch mediaType {
	case "audio/wav":
		return "audio.wav"
	case "audio/mpeg":
		return "audio.mp3"
	case "audio/mp4":
		return "audio.m4a"
	case "audio/webm":
		return "audio.webm"
	case "audio/ogg":
		return "audio.ogg"
	}
	return ""
}

const (
	transcribeModel = "gpt-transcribe"
	// AudioBytesMax is the provider's file bound.
	AudioBytesMax = 25_000_000
	// AudioSecondsMax is the longest audio transcribed: about an hour of speech fills transcriptLengthMax.
	AudioSecondsMax = 3600
	// A 25 MB voice note runs for minutes.
	transcribeTimeout = 2 * time.Minute
	// transcriptLengthMax bounds a transcript; a longer one is malformed.
	transcriptLengthMax = 64_000
)

// Audio is one voice note for transcription. Seconds is its length as the device reported it, or 0 when unknown: the
// server parses no media, so an unknown length reserves the longest.
type Audio struct {
	Type    string
	Bytes   sensitive.Media
	Seconds float64
}

// transcriptAnswer is transcription's JSON answer.
type transcriptAnswer struct {
	Text  *string `json:"text"`
	Usage *struct {
		Type         string  `json:"type"`
		Seconds      float64 `json:"seconds"`
		InputTokens  int64   `json:"input_tokens"`
		OutputTokens int64   `json:"output_tokens"`
		TotalTokens  int64   `json:"total_tokens"`
	} `json:"usage"`
}

// Languages are the languages the product understands (C60), as ISO 639-1 codes.
var Languages = []string{"en", "zh", "ms"}

// Transcribe returns a voice note's words, hinted at the languages the product understands (Languages); MediaTask
// routes the voice note to it.
func (g *Gateway) Transcribe(ctx context.Context, call Call, audio Audio) (sensitive.Text, error) {
	seconds := audio.Seconds
	if seconds == 0 {
		seconds = AudioSecondsMax
	}
	fields := [][2]string{{"model", transcribeModel}, {"response_format", "json"}}
	for _, language := range Languages {
		fields = append(fields, [2]string{"languages[]", language})
	}
	body, contentType, err := encodeForm(fields, audioFile(audio.Type), audio.Type, audio.Bytes)
	if err != nil {
		return sensitive.Text{}, err
	}
	// Whole minutes are reserved: the provider's rounding is not documented.
	cost := audioCost(math.Ceil(seconds/60) * 60)
	answer, spent, err := g.send(ctx, exchange{
		call: call, path: "audio/transcriptions", body: body, contentType: contentType, timeout: transcribeTimeout,
		reserved: cost, answerMax: answerMax,
	})
	var text string
	if err == nil {
		text, spent, err = readTranscript(answer, seconds, cost)
	}
	g.record(ctx, call, Transcribe, transcribeModel, KindOf(err), spent)
	return sensitive.NewText(text), err
}

// readTranscript reads a transcript and its cost: the reported duration's, or the audio's length when the provider
// reports tokens, since billing is per minute.
func readTranscript(body []byte, seconds float64, cost int64) (string, usage, error) {
	var answer transcriptAnswer
	if json.Unmarshal(body, &answer) != nil || answer.Text == nil {
		return "", unknownUsage(cost), fail(InvalidOutput, true, "envelope")
	}
	spent := unknownUsage(cost)
	switch u := answer.Usage; {
	case u != nil && u.Type == "duration" && u.Seconds >= 0:
		spent = usage{known: true, cost: audioCost(u.Seconds)}
	case u != nil && u.Type == "tokens" && u.InputTokens >= 0 && u.OutputTokens >= 0 &&
		u.InputTokens+u.OutputTokens == u.TotalTokens:
		spent = usage{known: true, input: u.InputTokens, output: u.OutputTokens, cost: audioCost(seconds)}
	}
	text := strings.TrimSpace(*answer.Text)
	if text == "" || utf8.RuneCountInString(text) > transcriptLengthMax {
		return "", spent, fail(InvalidOutput, false, "text")
	}
	return text, spent, nil
}
