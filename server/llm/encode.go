package llm

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"mime/multipart"
	"net/textproto"

	"telephone.computer/shared/sensitive"
)

// The request encoder: the one place content is revealed, into the bytes of a request body. Everything a model reads
// passes through encode or encodeForm, and nothing else in the package reads content.

// encode writes v as JSON, as v1's JSON.stringify did: markup unescaped, so a prompt reads <memory …> as the model
// saw it in v1, and no trailing newline.
func encode(v any) ([]byte, error) {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(v); err != nil {
		return nil, sensitive.WrapErr(err)
	}
	return bytes.TrimSuffix(out.Bytes(), []byte("\n")), nil
}

func encodeForm(fields [][2]string, name, mediaType string, file sensitive.Media) (body []byte, contentType string,
	err error) {
	var out bytes.Buffer
	form := multipart.NewWriter(&out)
	header := textproto.MIMEHeader{}
	header.Set("Content-Disposition", `form-data; name="file"; filename="`+name+`"`)
	header.Set("Content-Type", mediaType)
	part, err := form.CreatePart(header)
	if err != nil {
		return nil, "", sensitive.WrapErr(err)
	}
	if _, err := part.Write(sensitive.RevealMedia(file)); err != nil {
		return nil, "", sensitive.WrapErr(err)
	}
	for _, field := range fields {
		if err := form.WriteField(field[0], field[1]); err != nil {
			return nil, "", sensitive.WrapErr(err)
		}
	}
	if err := form.Close(); err != nil {
		return nil, "", sensitive.WrapErr(err)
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
	wireReplyOptionsInput struct {
		ReplyLanguage   string   `json:"replyLanguage"`
		Target          string   `json:"target"`
		RecentMessages  []string `json:"recentMessages,omitempty"`
		ObservedReplies []string `json:"observedReplies"`
		Memories        []string `json:"memories"`
		Ask             string   `json:"ask,omitempty"`
	}
	// wireJudgeInput is v1's judge input: the generation's input, then the case's notes and the options.
	wireJudgeInput struct {
		wireReplyOptionsInput
		Notes   string   `json:"notes"`
		Options []string `json:"options"`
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
		ID     string `json:"id"`
		Memory string `json:"memory"`
	}
	// wireImage is describe_media's user content: one image as a data URL.
	wireImage struct {
		Type     string `json:"type"`
		ImageURL string `json:"image_url"`
		Detail   string `json:"detail"`
	}
)

func encodeParticipants(in []ExtractParticipant) []wireParticipant {
	out := make([]wireParticipant, len(in))
	for i, p := range in {
		out[i] = wireParticipant{ID: p.ID, Name: sensitive.RevealText(p.Name), Self: p.Self}
	}
	return out
}

func encodeMessages(in []ExtractMessage) []wireMessage {
	out := make([]wireMessage, len(in))
	for i, m := range in {
		out[i] = wireMessage{
			ID: m.ID, SentAt: m.SentAt, Sender: m.Sender, Text: sensitive.RevealText(m.Text), ReplyTo: m.ReplyTo,
			Truncated: m.Truncated,
		}
	}
	return out
}

func encodePriors(in []ExtractPriorMemory) []wirePrior {
	out := make([]wirePrior, len(in))
	for i, m := range in {
		out[i] = wirePrior{ID: m.ID, Memory: sensitive.RevealText(m.Memory)}
	}
	return out
}

func encodeExtract(in ExtractInput) (string, error) {
	encoded, err := encode(wireExtractInput{
		MaxMemories: in.MaxMemories, Participants: encodeParticipants(in.Participants),
		Messages: encodeMessages(in.Messages), Memories: encodePriors(in.Memories), Remember: in.Remember,
	})
	return string(encoded), err
}

func encodeClassify(in ClassifyInput) (string, error) {
	targets := in.Targets
	if targets == nil {
		targets = []string{}
	}
	encoded, err := encode(wireClassifyInput{
		Participants: encodeParticipants(in.Participants), Messages: encodeMessages(in.Messages), Targets: targets,
	})
	return string(encoded), err
}

func encodeReplyOptions(in ReplyOptionsInput) (string, error) {
	encoded, err := encode(encodeReplyOptionsWire(in))
	return string(encoded), err
}

// encodeReplyOptionsWire leaves recentMessages out when there are none, as v1 did, and ask when there is none, so a
// plain generation sends v1's input; it writes the other lists even when empty.
func encodeReplyOptionsWire(in ReplyOptionsInput) wireReplyOptionsInput {
	return wireReplyOptionsInput{
		ReplyLanguage: in.ReplyLanguage, Target: sensitive.RevealText(in.Target),
		RecentMessages: encodeTexts(in.RecentMessages), ObservedReplies: encodeTexts(in.ObservedReplies),
		Memories: encodeTexts(in.Memories), Ask: sensitive.RevealText(in.Ask),
	}
}

// encodeJudge is judge_suggestions' user content: what the generation was sent, its options and the case's notes.
func encodeJudge(in ReplyOptionsInput, notes string, options []ReplyOption) (string, error) {
	texts := make([]sensitive.Text, len(options))
	for i, o := range options {
		texts[i] = o.Text
	}
	encoded, err := encode(wireJudgeInput{wireReplyOptionsInput: encodeReplyOptionsWire(in), Notes: notes,
		Options: encodeTexts(texts)})
	return string(encoded), err
}

// encodeDescribe is describe_media's user content: the image inline, as base64, never through the Files API.
func encodeDescribe(image Image) []wireImage {
	data := base64.StdEncoding.EncodeToString(sensitive.RevealMedia(image.Bytes))
	return []wireImage{{Type: "input_image", ImageURL: "data:" + image.Type + ";base64," + data, Detail: "auto"}}
}

func encodeTexts(texts []sensitive.Text) []string {
	out := make([]string, len(texts))
	for i, text := range texts {
		out[i] = sensitive.RevealText(text)
	}
	return out
}
