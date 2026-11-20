// Package fcm is the server's one client of Firebase Cloud Messaging's HTTP v1 API (RFC §7.7): it rings an Android
// device's FCM token with a doorbell, with the access tokens server/google gives the Firebase project's service
// account. It is a boundary (RFC §8.3), since a send's answer enters here: a 404, or a 400 whose error detail names the
// field message.token, says no install takes the token (ErrGone). A 403 with SENDER_ID_MISMATCH says the token
// belongs to another project (ErrForeign). Work backs off and retries refusals other than ErrGone. A refusal quotes
// nothing of an answer.
package fcm

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"time"

	"google.golang.org/protobuf/proto"

	"telephone.computer/server/config"
	"telephone.computer/server/google"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// Endpoint is FCM's HTTP v1 API; a project's sends go to <Endpoint><project>/messages:send.
const Endpoint = "https://fcm.googleapis.com/v1/projects/"

// Scope is the access a token is asked for: sending messages, and nothing else.
const Scope = "https://www.googleapis.com/auth/firebase.messaging"

// PayloadKey is the one key a doorbell's data holds, as apiv1.Doorbell's comment fixes it: never "data", which
// mautrix-whatsapp decodes as an object.
const PayloadKey = "doorbell"

// How the sender talks to FCM: a send, its token's exchange included, waits requestTimeout at most, and reads
// answerBytesMax of an answer at most.
const (
	requestTimeout = 10 * time.Second
	answerBytesMax = 64 << 10
)

// ErrGone says no install takes the token: the app was uninstalled, or the token was never one FCM issued. The
// registration holding it is dropped.
var ErrGone = errors.New("no install takes this FCM token")

// ErrForeign says the FCM token belongs to a different sender's project.
var ErrForeign = errors.New("this FCM token belongs to another sender's project")

// Sender rings FCM tokens as one Firebase project's service account.
type Sender struct {
	project string
	client  *http.Client
	tokens  *google.Tokens
}

// New returns a Sender for the project fcm configures, which reaches Google through client.
func New(fcm config.FCM, client *http.Client) *Sender {
	return &Sender{project: fcm.ProjectID, client: client, tokens: google.New(fcm.Account, Scope, client)}
}

// message is a send's body, as FCM's HTTP v1 API takes it.
type message struct {
	Message struct {
		Token   string            `json:"token"`
		Data    map[string]string `json:"data"`
		Android struct {
			Priority    string `json:"priority"`
			CollapseKey string `json:"collapse_key"`
		} `json:"android"`
	} `json:"message"`
}

// Send rings token with bell, at high priority so the device wakes at once, under collapse: a doorbell FCM still
// holds for an offline device is replaced by a later one under the same key. It returns ErrGone when no install takes
// the token, or ErrForeign when the token belongs to a different sender's project.
func (s *Sender) Send(ctx context.Context, token, collapse string, bell *apiv1.Doorbell) error {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	access, err := s.tokens.Token(ctx)
	if err != nil {
		return err
	}
	wire, err := proto.MarshalOptions{Deterministic: true}.Marshal(bell)
	if err != nil {
		return err
	}
	var m message
	m.Message.Token = token
	m.Message.Data = map[string]string{PayloadKey: base64.RawURLEncoding.EncodeToString(wire)}
	m.Message.Android.Priority, m.Message.Android.CollapseKey = "HIGH", collapse
	body, err := json.Marshal(m)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, Endpoint+s.project+"/messages:send",
		bytes.NewReader(body))
	if err != nil {
		return err
	}
	authorize(req, access)
	req.Header.Set("Content-Type", "application/json")
	status, answer, err := s.do(req)
	switch {
	case err != nil:
		return err
	case status == http.StatusOK:
		return nil
	case status == http.StatusNotFound, status == http.StatusBadRequest && slices.ContainsFunc(details(answer), namesToken):
		return ErrGone
	case status == http.StatusForbidden && slices.ContainsFunc(details(answer), senderMismatch):
		return ErrForeign
	case status == http.StatusUnauthorized:
		s.tokens.Forget()
	}
	return fmt.Errorf("fcm: a send answered %d", status)
}

// authorize gives req access, the service account's access token, as its Authorization header. It is the token's one
// consumer (scope.Encoders), the one place fcm reveals a secret.
func authorize(req *http.Request, access sensitive.Secret) {
	req.Header.Set("Authorization", "Bearer "+sensitive.RevealSecret(access))
}

// detail is one detail of a refusal: its type, a BadRequest's fields or an FcmError's code.
type detail struct {
	Type       string `json:"@type"`
	ErrorCode  string `json:"errorCode"`
	Violations []struct {
		Field string `json:"field"`
	} `json:"fieldViolations"`
}

// details reads only the error details used to classify a refusal.
func details(answer []byte) []detail {
	var refused struct {
		Error struct {
			Details []detail `json:"details"`
		} `json:"error"`
	}
	if json.Unmarshal(answer, &refused) != nil {
		return nil
	}
	return refused.Error.Details
}

// namesToken reports whether a BadRequest detail's field violations all name message.token.
func namesToken(d detail) bool {
	if d.Type != "type.googleapis.com/google.rpc.BadRequest" || len(d.Violations) == 0 {
		return false
	}
	for _, v := range d.Violations {
		if v.Field != "message.token" {
			return false
		}
	}
	return true
}

// senderMismatch reports whether an FcmError detail says the token is for a different project.
func senderMismatch(d detail) bool {
	return d.Type == "type.googleapis.com/google.firebase.fcm.v1.FcmError" && d.ErrorCode == "SENDER_ID_MISMATCH"
}

// do sends req and reads its answer's status and, at most answerBytesMax of it, its body.
func (s *Sender) do(req *http.Request) (int, []byte, error) {
	res, err := s.client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	answer, err := io.ReadAll(io.LimitReader(res.Body, answerBytesMax))
	if err := errors.Join(err, res.Body.Close()); err != nil {
		return 0, nil, err
	}
	return res.StatusCode, answer, nil
}
