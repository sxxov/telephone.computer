package client

import (
	"encoding/json"
	"errors"
	"log"
	"log/slog"

	"github.com/rs/zerolog"
	zlog "github.com/rs/zerolog/log"
	"go.mau.fi/util/exzerolog"

	fixturev1 "telephone.computer/tools/cmd/codegen/fixture/gen/fixture/v1"
)

// Send builds a request from the phone's own content and secret, and reads it back: the core may.
func Send(text, token string) (*fixturev1.EchoRequest, error) {
	r := &fixturev1.EchoRequest{Text: text, ChatKey: "chat", Token: token}
	if r.GetText() == "" || r.Text != text || r.GetToken() == "" {
		return nil, errors.New("empty request: " + r.GetChatKey())
	}
	slog.Info("sending", "chat", r.GetChatKey())
	return r, nil
}

// Logging prints the content and the secrets it holds.
func Logging(r *fixturev1.EchoRequest, s *fixturev1.Said, n *fixturev1.Notes, c *fixturev1.Credential) error {
	log.Printf("signed in with %s", c.GetToken()) // want `passes secret field fixture.v1.Credential.token to log.Printf`
	slog.Info("signed in", "credential", c)       // want `passes a message holding secret field fixture.v1.Credential.token to log/slog.Info`
	_ = errors.New(c.Token)                       // want `passes secret field fixture.v1.Credential.token to errors.New`
	slog.Info("sent", "request", r)               // want `passes a message holding content field fixture.v1.EchoRequest.text to log/slog.Info`
	log.Printf("sent %s", r.GetText())            // want `passes content field fixture.v1.EchoRequest.text to log.Printf`
	log.Print((s.GetText()))                      // want `passes content field fixture.v1.Said.text to log.Print`
	log.Print(n.Notes)                            // want `passes content field fixture.v1.Notes.notes to log.Print`
	log.Print(n.GetKeys())
	_, _ = json.Marshal(r)    // want `encoding/json.Marshal writes every field, content field fixture.v1.EchoRequest.text`
	return errors.New(r.Text) // want `passes content field fixture.v1.EchoRequest.text to errors.New`
}

// Logged writes the content and the secret it holds through bridgev2's logger, which each account's Log is, its global
// logger and mautrix's helpers for it.
func Logged(log zerolog.Logger, r *fixturev1.EchoRequest, c *fixturev1.Credential) {
	log.Info().Str("chat", r.GetChatKey()).Msg("sending")
	log.Info().Str("text", r.GetText()).Msg("sent")        // want `passes content field fixture.v1.EchoRequest.text to \(\*github.com/rs/zerolog.Event\).Str`
	log.Info().Interface("credential", c).Msg("signed in") // want `passes a message holding secret field fixture.v1.Credential.token to \(\*github.com/rs/zerolog.Event\).Interface`
	log.Info().Msg(r.Text)                                 // want `passes content field fixture.v1.EchoRequest.text to \(\*github.com/rs/zerolog.Event\).Msg`
	log.Info().Msgf("sent %s", r.GetText())                // want `passes content field fixture.v1.EchoRequest.text to \(\*github.com/rs/zerolog.Event\).Msgf`
	log.Info().Any("request", r).Msg("sent")               // want `passes a message holding content field fixture.v1.EchoRequest.text to \(\*github.com/rs/zerolog.Event\).Any`
	_ = log.With().Str("text", r.GetText()).Logger()       // want `passes content field fixture.v1.EchoRequest.text to \(github.com/rs/zerolog.Context\).Str`
	zlog.Print(r.GetText())                                // want `passes content field fixture.v1.EchoRequest.text to github.com/rs/zerolog/log.Print`
	exzerolog.AddStr(zerolog.Arr(), r.GetText())           // want `passes content field fixture.v1.EchoRequest.text to go.mau.fi/util/exzerolog.AddStr`
}
