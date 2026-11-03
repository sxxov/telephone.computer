package notes

import (
	"errors"
	"fmt"
	"log/slog"

	"github.com/getsentry/sentry-go"

	fixturev1 "telephone.computer/shared/gen/api/fixture/v1"
)

// Metadata reads only fields that hold no content, and logs messages that hold none.
func Metadata(n *fixturev1.Note, e *fixturev1.Event, v *fixturev1.Version) string {
	slog.Info("note", "title", n.Title, "author", n.GetAuthor().GetName(), "joined", e.GetJoined(), "version", v)
	_ = v.String()
	return fmt.Sprint(n.GetTitle(), v)
}

// Reading uses the content itself.
func Reading(n *fixturev1.Note, e *fixturev1.Event, t *fixturev1.Thread) string {
	text := n.Text   // want `uses CONTENT field api.fixture.v1.Note.text`
	_ = n.GetText()  // want `uses CONTENT field api.fixture.v1.Note.text`
	_ = e.GetSaid()  // want `uses CONTENT field api.fixture.v1.Event.said`
	if w, ok := e.Body.(*fixturev1.Event_Said); ok {
		text += w.Said // want `uses CONTENT field api.fixture.v1.Event.said`
	}
	for _, note := range t.GetNotes() {
		text += note.GetText() // want `uses CONTENT field api.fixture.v1.Note.text`
	}
	read := n.GetText // want `uses CONTENT field api.fixture.v1.Note.text`
	_ = read
	return text
}

// Writing puts content in a message: a response carries none.
func Writing(text string) (*fixturev1.Note, *fixturev1.Event) {
	n := &fixturev1.Note{Text: text, Title: "t"} // want `uses CONTENT field api.fixture.v1.Note.text`
	n.Text = text                                // want `uses CONTENT field api.fixture.v1.Note.text`
	return n, &fixturev1.Event{Body: &fixturev1.Event_Said{Said: text}} // want `uses CONTENT field api.fixture.v1.Event.said`
}

// Printing hands a message that holds content to whatever prints it.
func Printing(n *fixturev1.Note, t *fixturev1.Thread, e fixturev1.Event) error {
	slog.Info("note", "note", n)               // want `passes a message holding CONTENT field api.fixture.v1.Note.text to log/slog.Info`
	slog.Default().Info("thread", slog.Any("t", t)) // want `passes a message holding CONTENT field api.fixture.v1.Note.text to log/slog.Any`
	_ = n.String()                            // want `String\(\) prints every field, CONTENT field api.fixture.v1.Note.text among them`
	fmt.Println([]*fixturev1.Note{n})         // want `passes a message holding CONTENT field api.fixture.v1.Note.text to fmt.Println`
	sentry.ConfigureScope(func(scope *sentry.Scope) {
		scope.SetExtra("event", e) // want `passes a message holding CONTENT field api.fixture.v1.Event.said to \(\*github.com/getsentry/sentry-go.Scope\).SetExtra`
	})
	if n == nil {
		panic(t) // want `passes a message holding CONTENT field api.fixture.v1.Note.text to panic`
	}
	return errors.Join(fmt.Errorf("note %v", n)) // want `passes a message holding CONTENT field api.fixture.v1.Note.text to fmt.Errorf`
}
