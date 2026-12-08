package client

import (
	"encoding/json"
	"fmt"
	"log"
	"log/slog"
	"strings"

	"github.com/rs/zerolog"
	"go.mau.fi/util/exzerolog"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

// Deep hands a sink content inside a larger value: a sum, a conversion, a literal or another call's argument. A
// sink's call inside another is judged as its own.
func Deep(r *fixturev1.EchoRequest, c *fixturev1.Credential) {
	log.Print("text: " + r.Text)                                 // want `passes content field fixture.v1.EchoRequest.text to log.Print`
	log.Print(string(r.GetMedia()))                              // want `passes content field fixture.v1.EchoRequest.media to log.Print`
	slog.Info("lines", "l", []string{r.Text})                    // want `passes content field fixture.v1.EchoRequest.text to log/slog.Info`
	slog.Info("notes", "n", map[string]string{"k": r.GetText()}) // want `passes content field fixture.v1.EchoRequest.text to log/slog.Info`
	log.Print(strings.ToUpper(r.GetParts()[0].GetCaption()))     // want `passes content field fixture.v1.EchoRequest.Part.caption to log.Print`
	log.Print(fmt.Sprint(c.Token))                               // want `passes secret field fixture.v1.Credential.token to fmt.Sprint`
	slog.Info("all", "r", []any{r})                              // want `passes a message holding content field fixture.v1.EchoRequest.text to log/slog.Info`
	_, _ = json.Marshal(map[string]any{"r": r})                  // want `encoding/json.Marshal writes every field, content field fixture.v1.EchoRequest.text`
}

// DeepEvents does the same through bridgev2's logger and mautrix's helpers for it.
func DeepEvents(z zerolog.Logger, r *fixturev1.EchoRequest) {
	z.Info().Str("text", "x"+r.Text).Msg("sent")                             // want `passes content field fixture.v1.EchoRequest.text to \(\*github.com/rs/zerolog.Event\).Str`
	z.Info().Msg(string(r.GetMedia()))                                       // want `passes content field fixture.v1.EchoRequest.media to \(\*github.com/rs/zerolog.Event\).Msg`
	z.Info().Strs("lines", []string{r.Text}).Msg("sent")                     // want `passes content field fixture.v1.EchoRequest.text to \(\*github.com/rs/zerolog.Event\).Strs`
	z.Info().Fields(map[string]any{"text": r.GetText()}).Msg("sent")         // want `passes content field fixture.v1.EchoRequest.text to \(\*github.com/rs/zerolog.Event\).Fields`
	z.Info().Array("lines", exzerolog.ArrayOfStrs(r.GetLines())).Msg("sent") // want `passes content field fixture.v1.EchoRequest.lines to go.mau.fi/util/exzerolog.ArrayOfStrs`
	text := r.GetText()
	z.Info().Str("text", text).Int("length", len(text)).Msg("sent") // want `passes content field fixture.v1.EchoRequest.text to \(\*github.com/rs/zerolog.Event\).Str, through text`
}

// Through hands a sink content through the local variables that hold it, from a read, from each other, and from a
// range over a content field, its values, and a map's keys.
func Through(r *fixturev1.EchoRequest, n *fixturev1.Notes, c *fixturev1.Credential) {
	text := r.GetText()
	log.Print(text) // want `passes content field fixture.v1.EchoRequest.text to log.Print, through text`
	upper := strings.ToUpper(text)
	log.Print("upper " + upper) // want `through upper`
	var token = c.GetToken()
	log.Print(token[:4]) // want `passes secret field fixture.v1.Credential.token to log.Print, through token`
	for _, line := range r.GetLines() {
		log.Print(line) // want `passes content field fixture.v1.EchoRequest.lines to log.Print, through line`
	}
	for key, note := range n.GetNotes() {
		log.Print(key, note) // want `through key` `through note`
	}
	for i := range r.GetLines() {
		log.Print(i)
	}
}

// Facts hands a sink only what content's facts say, a length or a comparison, and fields that hold none.
func Facts(r *fixturev1.EchoRequest, n *fixturev1.Notes) {
	text := r.GetText()
	empty := text == ""
	size := len(text)
	log.Print(len(r.Text), r.Text == "", len(text), strings.Contains(text, "x"), empty, size)
	log.Print(r.GetChatKey(), r.GetLimit(), r.GetKind(), r.GetDigest())
	for key := range n.GetKeys() {
		log.Print(key)
	}
	_ = fmt.Errorf("%d lines", len(r.GetLines()))
}

// Unnamed reads fields through what an unnamed struct embeds, as a decoder's target embeds a library's claims: a
// generated message's content field is still content, and a plain field is not.
func Unnamed(r *fixturev1.EchoRequest) {
	held := struct {
		*fixturev1.EchoRequest
		Note string
	}{EchoRequest: r}
	log.Print(held.Text) // want `passes content field fixture.v1.EchoRequest.text to log.Print`
	log.Print(held.Note)
	var stamped struct {
		stamp
		Note string
	}
	log.Print(stamped.Issuer)
}

// stamp is a named struct with a plain field, which an unnamed struct embeds.
type stamp struct{ Issuer string }
