package client

import (
	"encoding/json"
	"errors"
	"log"
	"log/slog"

	fixturev1 "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
)

// Send builds a request from the phone's own content and reads it back: the core may.
func Send(text string) (*fixturev1.EchoRequest, error) {
	r := &fixturev1.EchoRequest{Text: text, ChatKey: "chat"}
	if r.GetText() == "" || r.Text != text {
		return nil, errors.New("empty request: " + r.GetChatKey())
	}
	slog.Info("sending", "chat", r.GetChatKey())
	return r, nil
}

// Logging prints the content it holds.
func Logging(r *fixturev1.EchoRequest, s *fixturev1.Said, n *fixturev1.Notes) error {
	slog.Info("sent", "request", r)    // want `passes a message holding content field fixture.v1.EchoRequest.text to log/slog.Info`
	log.Printf("sent %s", r.GetText()) // want `passes content field fixture.v1.EchoRequest.text to log.Printf`
	log.Print((s.GetText()))           // want `passes content field fixture.v1.Said.text to log.Print`
	log.Print(n.Notes)                 // want `passes content field fixture.v1.Notes.notes to log.Print`
	log.Print(n.GetKeys())
	_, _ = json.Marshal(r)    // want `encoding/json.Marshal writes every field, content field fixture.v1.EchoRequest.text`
	return errors.New(r.Text) // want `passes content field fixture.v1.EchoRequest.text to errors.New`
}
