package llm

import (
	"context"
	"encoding/json"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	"telephone.computer/shared/sensitive"
)

// formatAudioFile is the file name transcription expects for an audio type it takes, or ""; Ogg carries WhatsApp's Opus
// voice notes.
func formatAudioFile(mediaType string) string {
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

// AudioLanguages are the languages the product understands (C60), as ISO 639-1 codes.
var AudioLanguages = []string{"en", "zh", "ms"}

// TranscribeAudio returns a voice note's words, hinted at the languages the product understands (Languages);
// ChooseMediaTask routes the voice note to it.
func (g *Gateway) TranscribeAudio(ctx context.Context, call Call, audio Audio) (sensitive.Text, error) {
	seconds := audio.Seconds
	if seconds == 0 {
		seconds = AudioSecondsMax
	}
	fields := [][2]string{{"model", transcribeModel}, {"response_format", "json"}}
	for _, language := range AudioLanguages {
		fields = append(fields, [2]string{"languages[]", language})
	}
	body, contentType, err := encodeForm(fields, formatAudioFile(audio.Type), audio.Type, audio.Bytes)
	if err != nil {
		return sensitive.Text{}, err
	}
	// Whole minutes are reserved: the provider's rounding is not documented.
	cost := estimateAudioCost(math.Ceil(seconds/60) * 60)
	answer, spent, err := g.dispatch(ctx, dispatchExchange{
		call: call, path: "audio/transcriptions", body: body, contentType: contentType, timeout: transcribeTimeout,
		reserved: cost, answerMax: dispatchAnswerMax,
	})
	var text string
	if err == nil {
		text, spent, err = readTranscript(answer, seconds, cost)
	}
	g.record(ctx, call, Transcribe, transcribeModel, ReadFailureKind(err), spent)
	return sensitive.NewText(text), err
}

// readTranscript reads a transcript and its cost: the reported duration's, or the audio's length when the provider
// reports tokens, since billing is per minute.
func readTranscript(body []byte, seconds float64, cost int64) (string, costUsage, error) {
	var answer transcriptAnswer
	if json.Unmarshal(body, &answer) != nil || answer.Text == nil {
		return "", reserveUnknownCost(cost), buildFailure(InvalidOutput, true, "envelope")
	}
	spent := reserveUnknownCost(cost)
	switch u := answer.Usage; {
	case u != nil && u.Type == "duration" && u.Seconds >= 0:
		spent = costUsage{known: true, cost: estimateAudioCost(u.Seconds)}
	case u != nil && u.Type == "tokens" && u.InputTokens >= 0 && u.OutputTokens >= 0 &&
		u.InputTokens+u.OutputTokens == u.TotalTokens:
		spent = costUsage{known: true, input: u.InputTokens, output: u.OutputTokens, cost: estimateAudioCost(seconds)}
	}
	text := strings.TrimSpace(*answer.Text)
	if text == "" || utf8.RuneCountInString(text) > transcriptLengthMax {
		return "", spent, buildFailure(InvalidOutput, false, "text")
	}
	return text, spent, nil
}
