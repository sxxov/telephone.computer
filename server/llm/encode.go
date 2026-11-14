package llm

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"math"
	"mime/multipart"
	"net/textproto"
	"unicode/utf8"

	"telephone.computer/shared/sensitive"
)

// The request encoder: the one place content is revealed, into the bytes of a request body. Everything a model reads
// passes through encode or encodeForm, and nothing else in the package reads content.

// encode writes v as JSON, as v1's JSON.stringify did: markup unescaped, so a prompt reads <memory …> as the model saw
// it in v1, and no trailing newline.
func encode(v any) ([]byte, error) {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(v); err != nil {
		return nil, sensitive.NewErr(err)
	}
	return bytes.TrimSuffix(out.Bytes(), []byte("\n")), nil
}

// encodeForm writes a multipart form of fields, in order, and then one file of mediaType named name.
func encodeForm(fields [][2]string, name, mediaType string, file sensitive.Media) (body []byte, contentType string,
	err error) {
	var out bytes.Buffer
	form := multipart.NewWriter(&out)
	header := textproto.MIMEHeader{}
	header.Set("Content-Disposition", `form-data; name="file"; filename="`+name+`"`)
	header.Set("Content-Type", mediaType)
	part, err := form.CreatePart(header)
	if err != nil {
		return nil, "", sensitive.NewErr(err)
	}
	if _, err := part.Write(sensitive.RevealMedia(file)); err != nil {
		return nil, "", sensitive.NewErr(err)
	}
	for _, field := range fields {
		if err := form.WriteField(field[0], field[1]); err != nil {
			return nil, "", sensitive.NewErr(err)
		}
	}
	if err := form.Close(); err != nil {
		return nil, "", sensitive.NewErr(err)
	}
	return out.Bytes(), form.FormDataContentType(), nil
}

// The inputs as the model reads them: v1's JSON, key for key and in v1's order.
type (
	wireExtractInput struct {
		MaxMemories  int               `json:"maxMemories"`
		Participants []wireParticipant `json:"participants"`
		Messages     []wireMessage     `json:"messages"`
		Memories     []wirePrior       `json:"memories"`
		Remember     string            `json:"remember,omitempty"`
	}
	wireClassifyInput struct {
		Participants []wireParticipant `json:"participants"`
		Messages     []wireMessage     `json:"messages"`
		Targets      []string          `json:"targets"`
	}
	wireParticipant struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Self bool   `json:"self"`
	}
	wireMessage struct {
		ID        string `json:"id"`
		SentAt    string `json:"sentAt"`
		Sender    string `json:"sender"`
		Text      string `json:"text"`
		ReplyTo   string `json:"replyTo,omitempty"`
		Truncated bool   `json:"truncated,omitempty"`
	}
	wirePrior struct {
		ID       string     `json:"id"`
		Memory   string     `json:"memory"`
		Calendar []wireHead `json:"calendar"`
	}
	wireHead struct {
		ID       string       `json:"id"`
		Kind     CalendarKind `json:"kind"`
		FromDate string       `json:"fromDate,omitempty"`
		ToDate   string       `json:"toDate,omitempty"`
		FromAt   string       `json:"fromAt,omitempty"`
		ToAt     string       `json:"toAt,omitempty"`
		TimeZone string       `json:"timeZone,omitempty"`
	}
	// wireImage is describe_media's user content: one image as a data URL.
	wireImage struct {
		Type     string `json:"type"`
		ImageURL string `json:"image_url"`
		Detail   string `json:"detail"`
	}
)

func wireParticipants(in []Participant) []wireParticipant {
	out := make([]wireParticipant, len(in))
	for i, p := range in {
		out[i] = wireParticipant{ID: p.ID, Name: sensitive.RevealText(p.Name), Self: p.Self}
	}
	return out
}

func wireMessages(in []Message) []wireMessage {
	out := make([]wireMessage, len(in))
	for i, m := range in {
		out[i] = wireMessage{
			ID: m.ID, SentAt: m.SentAt, Sender: m.Sender, Text: sensitive.RevealText(m.Text), ReplyTo: m.ReplyTo,
			Truncated: m.Truncated,
		}
	}
	return out
}

func wirePriors(in []PriorMemory) []wirePrior {
	out := make([]wirePrior, len(in))
	for i, m := range in {
		heads := make([]wireHead, len(m.Calendar))
		for j, h := range m.Calendar {
			heads[j] = wireHead(h)
		}
		out[i] = wirePrior{ID: m.ID, Memory: m.Memory, Calendar: heads}
	}
	return out
}

// wireExtract is extract_window's user message: the input as JSON.
func wireExtract(in ExtractInput) (string, error) {
	encoded, err := encode(wireExtractInput{
		MaxMemories: in.MaxMemories, Participants: wireParticipants(in.Participants),
		Messages: wireMessages(in.Messages), Memories: wirePriors(in.Memories), Remember: in.Remember,
	})
	return string(encoded), err
}

// wireClassify is classify_replyability's user message: the input as JSON.
func wireClassify(in ClassifyInput) (string, error) {
	targets := in.Targets
	if targets == nil {
		targets = []string{}
	}
	encoded, err := encode(wireClassifyInput{
		Participants: wireParticipants(in.Participants), Messages: wireMessages(in.Messages), Targets: targets,
	})
	return string(encoded), err
}

// wireDescribe is describe_media's user content: the image inline, as base64, never through the Files API.
func wireDescribe(image Image) []wireImage {
	data := base64.StdEncoding.EncodeToString(sensitive.RevealMedia(image.Bytes))
	return []wireImage{{Type: "input_image", ImageURL: "data:" + image.Type + ";base64," + data, Detail: "auto"}}
}

// requestOverhead is what Size counts for an empty string: its quotes, encoded twice.
const requestOverhead = len(`"\"\""`)

// Size is the bytes v takes in a request body. A call's input travels as a JSON string inside the request's JSON, so
// it is encoded twice and each escape grows twice. A value the encoder refuses, which these types never are, sizes
// past any bound.
func Size[T Participant | Message | PriorMemory](v T) int {
	var wire any
	switch v := any(v).(type) {
	case Participant:
		wire = wireParticipants([]Participant{v})[0]
	case Message:
		wire = wireMessages([]Message{v})[0]
	case PriorMemory:
		wire = wirePriors([]PriorMemory{v})[0]
	}
	return twice(wire)
}

// twice is the length of v encoded as JSON, then again as a JSON string.
func twice(v any) int {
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

// Measure is how Cut counts a text's size, the sum of its runes' sizes.
type Measure int

// The measures.
const (
	// TextBytes counts a text's UTF-8 bytes, as an embedding input's bound does.
	TextBytes Measure = iota
	// BodyBytes counts the bytes a text takes in a request body, its quotes aside: a message's JSON is a string
	// inside JSON, so a quote takes four bytes and a newline three.
	BodyBytes
)

// size is s's size by m.
func (m Measure) size(s string) int {
	switch m {
	case TextBytes:
	case BodyBytes:
		return twice(s) - requestOverhead
	}
	return len(s)
}

// Cut is text cut at a rune so that it measures at most most, and says whether it was cut.
func Cut(text sensitive.Text, most int, measure Measure) (sensitive.Text, bool) {
	s := sensitive.RevealText(text)
	if measure.size(s) <= most {
		return text, false
	}
	size, end := 0, 0
	for i, r := range s {
		size += measure.size(string(r))
		if size > most {
			break
		}
		end = i + utf8.RuneLen(r)
	}
	return sensitive.NewText(s[:end]), true
}

// wireEmbed is the embedding request's input.
func wireEmbed(texts []sensitive.Text) []string {
	out := make([]string, len(texts))
	for i, text := range texts {
		out[i] = sensitive.RevealText(text)
	}
	return out
}
