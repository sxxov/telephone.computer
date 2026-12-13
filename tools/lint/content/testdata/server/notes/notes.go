package notes

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"

	"github.com/getsentry/sentry-go"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/encoding/prototext"
	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/shared/sensitive"
	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
	"telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1/fixturev1server"
)

// Metadata reads only fields that hold no content or secret, and logs messages that hold none. A wrapper declared NONE
// is not content, nor is what it wraps.
func Metadata(r *fixturev1.EchoRequest, s *fixturev1.Said, n *fixturev1.Notes, w *fixturev1.Wrapped,
	at *timestamppb.Timestamp, c *fixturev1.Credential,
) string {
	slog.Info("echo", "digest", r.Digest, "chat", r.GetChatKey(), "kind", r.GetKind(), "joined", s.GetJoined(),
		"keys", n.GetKeys(), "label", w.GetLabel(), "value", w.GetLabel().GetValue(), "at", at,
		"device", c.GetDeviceId())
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
	_ = r.GetToken() // want `uses secret field fixture.v1.EchoRequest.token: here a secret is a sensitive.Secret, which the generated handlers make, and only the packages that issue or check one \(scope.SecretFields\) use the field`
	return text
}

// Writing puts content in a message: a response's content is set only by go-server's generated converter. A string
// that declares nothing counts as content.
func Writing(text string) (*fixturev1.EchoResponse, *fixturev1.Said) {
	r := &fixturev1.EchoResponse{Printed: text, Lengths: []uint32{1}} // want `uses content field fixture.v1.EchoResponse.printed`
	r.Printed = text                                                  // want `uses content field fixture.v1.EchoResponse.printed`
	return r, &fixturev1.Said{Body: &fixturev1.Said_Text{Text: text}} // want `uses content field fixture.v1.Said.text`
}

// Replying returns content as a handler does, a sensitive.Text in a reply struct, which only the generated handler
// converts into the response once the handler has returned. Reading that response, or filling it here, is a use.
func Replying(text sensitive.Text, res *fixturev1.EchoResponse) fixturev1server.EchoResponse {
	_ = res.GetSaid() // want `uses content field fixture.v1.EchoResponse.said`
	res.Lines = nil   // want `uses content field fixture.v1.EchoResponse.lines`
	return fixturev1server.EchoResponse{Said: text, Lines: []sensitive.Text{text}}
}

// Issuing puts a secret in a message, which only a package that checks or uses a credential may.
func Issuing(token string) *fixturev1.Credential {
	c := &fixturev1.Credential{Token: token, DeviceId: "d1"} // want `uses secret field fixture.v1.Credential.token`
	c.Token = token                                          // want `uses secret field fixture.v1.Credential.token`
	return c
}

// Printing hands a message that holds content or a secret to whatever prints it.
func Printing(r *fixturev1.EchoRequest, c *fixturev1.Captions, s fixturev1.Said, w *fixturev1.Wrapped,
	cred *fixturev1.Credential,
) error {
	slog.Info("signed in", "credential", cred)        // want `passes a message holding secret field fixture.v1.Credential.token to log/slog.Info`
	slog.Info("echo", "request", r)                   // want `passes a message holding content field fixture.v1.EchoRequest.text to log/slog.Info`
	slog.Default().Info("captions", slog.Any("c", c)) // want `passes a message holding content field fixture.v1.EchoRequest.Part.caption to log/slog.Any`
	_ = r.String()                                    // want `String\(\) prints every field, content field fixture.v1.EchoRequest.text among them`
	fmt.Println([]*fixturev1.EchoRequest{r})          // want `passes a message holding content field fixture.v1.EchoRequest.text to fmt.Println`
	fmt.Println(map[string]*fixturev1.Captions{})     // want `passes a message holding content field fixture.v1.EchoRequest.Part.caption to fmt.Println`
	fmt.Println("all", []any{r, c})                   // want `holding content field fixture.v1.EchoRequest.text to fmt.Println` `holding content field fixture.v1.EchoRequest.Part.caption to fmt.Println`
	sentry.ConfigureScope(func(scope *sentry.Scope) {
		scope.SetExtra("said", s) // want `passes a message holding content field fixture.v1.Said.text to \(\*github.com/getsentry/sentry-go.Scope\).SetExtra`
	})
	slog.Info("wrapped", "w", w) // want `passes a message holding content field fixture.v1.Wrapped.draft to log/slog.Info`
	if r == nil {
		panic(c) // want `passes a message holding content field fixture.v1.EchoRequest.Part.caption to panic`
	}
	return errors.Join(fmt.Errorf("echo %v", r)) // want `passes a message holding content field fixture.v1.EchoRequest.text to fmt.Errorf`
}

// Encoding writes a message out whole, as String() does. One that holds no content or secret may be.
func Encoding(r *fixturev1.EchoRequest, c *fixturev1.Captions, at *timestamppb.Timestamp, w io.Writer,
	cred *fixturev1.Credential,
) {
	_ = protojson.Format(cred)                              // want `protojson.Format writes every field, secret field fixture.v1.Credential.token among them`
	_ = protojson.Format(r)                                 // want `google.golang.org/protobuf/encoding/protojson.Format writes every field, content field fixture.v1.EchoRequest.text among them`
	_, _ = protojson.Marshal(r)                             // want `protojson.Marshal writes every field, content field fixture.v1.EchoRequest.text`
	_ = protojson.MarshalOptions{}.Format(c)                // want `\(google.golang.org/protobuf/encoding/protojson.MarshalOptions\).Format writes every field, content field fixture.v1.EchoRequest.Part.caption`
	_, _ = protojson.MarshalOptions{}.Marshal(r)            // want `protojson.MarshalOptions\).Marshal writes every field`
	_, _ = protojson.MarshalOptions{}.MarshalAppend(nil, r) // want `protojson.MarshalOptions\).MarshalAppend writes every field`
	_ = prototext.Format(r)                                 // want `prototext.Format writes every field`
	_, _ = prototext.Marshal(r)                             // want `prototext.Marshal writes every field`
	_ = prototext.MarshalOptions{}.Format(r)                // want `prototext.MarshalOptions\).Format writes every field`
	_, _ = prototext.MarshalOptions{}.Marshal(r)            // want `prototext.MarshalOptions\).Marshal writes every field`
	_, _ = prototext.MarshalOptions{}.MarshalAppend(nil, r) // want `prototext.MarshalOptions\).MarshalAppend writes every field`
	_, _ = json.Marshal([]*fixturev1.EchoRequest{r})        // want `encoding/json.Marshal writes every field, content field fixture.v1.EchoRequest.text`
	_, _ = json.MarshalIndent(c, "", " ")                   // want `encoding/json.MarshalIndent writes every field, content field fixture.v1.EchoRequest.Part.caption`
	_ = json.NewEncoder(w).Encode(r)                        // want `\(\*encoding/json.Encoder\).Encode writes every field`
	_ = protojson.Format(at)
	_, _ = json.Marshal(at)
}
