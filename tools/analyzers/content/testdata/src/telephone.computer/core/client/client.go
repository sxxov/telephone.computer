package client

import (
	"errors"
	"log"
	"log/slog"

	fixturev1 "telephone.computer/shared/gen/api/fixture/v1"
)

// Send builds a request from the phone's own content and reads it back: the core may.
func Send(text string) (*fixturev1.Note, error) {
	n := &fixturev1.Note{Text: text, Title: "draft"}
	if n.GetText() == "" || n.Text != text {
		return nil, errors.New("empty note: " + n.GetTitle())
	}
	slog.Info("sending", "title", n.GetTitle())
	return n, nil
}

// Logging prints the content it holds.
func Logging(n *fixturev1.Note, e *fixturev1.Event) error {
	slog.Info("sent", "note", n)       // want `passes a message holding CONTENT field api.fixture.v1.Note.text to log/slog.Info`
	log.Printf("sent %s", n.GetText()) // want `passes CONTENT field api.fixture.v1.Note.text to log.Printf`
	log.Print((e.GetSaid()))           // want `passes CONTENT field api.fixture.v1.Event.said to log.Print`
	return errors.New(n.Text)          // want `passes CONTENT field api.fixture.v1.Note.text to errors.New`
}
