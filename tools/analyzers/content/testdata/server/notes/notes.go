package notes

import (
	"errors"
	"fmt"
	"log/slog"

	"github.com/getsentry/sentry-go"
	"google.golang.org/protobuf/types/known/timestamppb"

	fixturev1 "telephone.computer/tools/codegen/fixture/gen/fixture/v1"
)

// Metadata reads only fields that hold no content, and logs messages that hold none. A wrapper declared NONE is not
// content, nor is what it wraps.
func Metadata(r *fixturev1.EchoRequest, s *fixturev1.Said, n *fixturev1.Notes, w *fixturev1.Wrapped,
	at *timestamppb.Timestamp,
) string {
	slog.Info("echo", "digest", r.Digest, "chat", r.GetChatKey(), "kind", r.GetKind(), "joined", s.GetJoined(),
		"keys", n.GetKeys(), "label", w.GetLabel(), "value", w.GetLabel().GetValue(), "at", at)
	_ = at.String()
	return fmt.Sprint(r.GetLimit(), at)
}

// Reading uses the content itself.
func Reading(r *fixturev1.EchoRequest, s *fixturev1.Said, c *fixturev1.Captions, n *fixturev1.Notes,
	w *fixturev1.Wrapped,
) string {
	text := r.Text   // want `uses content field fixture.v1.EchoRequest.text`
	_ = r.GetMedia() // want `uses content field fixture.v1.EchoRequest.media`
	_ = s.GetText()  // want `uses content field fixture.v1.Said.text`
	if w, ok := s.Body.(*fixturev1.Said_Text); ok {
		text += w.Text // want `uses content field fixture.v1.Said.text`
	}
	for _, part := range c.GetCaptions() {
		text += part.GetCaption() // want `uses content field fixture.v1.EchoRequest.Part.caption`
	}
	text += n.Drafts[1] // want `uses content field fixture.v1.Notes.drafts`
	_ = w.GetDraft()    // want `uses content field fixture.v1.Wrapped.draft`
	read := r.GetText   // want `uses content field fixture.v1.EchoRequest.text`
	_ = read
	return text
}

// Writing puts content in a message: a response carries none. A string that declares nothing counts as content.
func Writing(text string) (*fixturev1.EchoResponse, *fixturev1.Said) {
	r := &fixturev1.EchoResponse{Printed: text, Lengths: []uint32{1}} // want `uses content field fixture.v1.EchoResponse.printed`
	r.Printed = text                                                  // want `uses content field fixture.v1.EchoResponse.printed`
	return r, &fixturev1.Said{Body: &fixturev1.Said_Text{Text: text}} // want `uses content field fixture.v1.Said.text`
}

// Printing hands a message that holds content to whatever prints it.
func Printing(r *fixturev1.EchoRequest, c *fixturev1.Captions, s fixturev1.Said, w *fixturev1.Wrapped) error {
	slog.Info("echo", "request", r)                   // want `passes a message holding content field fixture.v1.EchoRequest.text to log/slog.Info`
	slog.Default().Info("captions", slog.Any("c", c)) // want `passes a message holding content field fixture.v1.EchoRequest.Part.caption to log/slog.Any`
	_ = r.String()                                    // want `String\(\) prints every field, content field fixture.v1.EchoRequest.text among them`
	fmt.Println([]*fixturev1.EchoRequest{r})          // want `passes a message holding content field fixture.v1.EchoRequest.text to fmt.Println`
	fmt.Println(map[string]*fixturev1.Captions{})     // want `passes a message holding content field fixture.v1.EchoRequest.Part.caption to fmt.Println`
	sentry.ConfigureScope(func(scope *sentry.Scope) {
		scope.SetExtra("said", s) // want `passes a message holding content field fixture.v1.Said.text to \(\*github.com/getsentry/sentry-go.Scope\).SetExtra`
	})
	slog.Info("wrapped", "w", w) // want `passes a message holding content field fixture.v1.Wrapped.draft to log/slog.Info`
	if r == nil {
		panic(c) // want `passes a message holding content field fixture.v1.EchoRequest.Part.caption to panic`
	}
	return errors.Join(fmt.Errorf("echo %v", r)) // want `passes a message holding content field fixture.v1.EchoRequest.text to fmt.Errorf`
}
