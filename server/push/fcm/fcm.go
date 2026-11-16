// Package fcm is the server's one client of Firebase Cloud Messaging's HTTP v1 API (RFC §7.7): it rings an Android
// device's FCM token with a doorbell, as the Firebase project's service account. It is a boundary (RFC §8.3), since
// two answers enter here. Google's token endpoint answers with an access token, refused whole unless it holds one and
// its lifetime, and kept until shortly before it expires. A send answers with a status: a 404, or a 400 whose error
// detail names the field message.token, says no install takes the token (ErrGone), and any other refusal is an error,
// so the work that sent it backs off and retries. A refusal quotes nothing of an answer.
package fcm

import (
	"bytes"
	"context"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"google.golang.org/protobuf/proto"

	"telephone.computer/server/config"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// Endpoint is FCM's HTTP v1 API; a project's sends go to <Endpoint><project>/messages:send.
const Endpoint = "https://fcm.googleapis.com/v1/projects/"

// TokenURI is Google's token endpoint, which gives the service account's access tokens.
const TokenURI = "https://oauth2.googleapis.com/token"

// Scope is the access a token is asked for: sending messages, and nothing else.
const Scope = "https://www.googleapis.com/auth/firebase.messaging"

// PayloadKey is the one key a doorbell's data holds, as apiv1.Doorbell's comment fixes it: never "data", which
// mautrix-whatsapp decodes as an object.
const PayloadKey = "doorbell"

// How the sender talks to Google. A request waits requestTimeout at most and reads answerBytesMax of an answer at
// most. An assertion is valid for assertionLifetime, the most Google takes, and an access token is renewed
// renewBefore its expiry, so none is sent as it expires.
const (
	requestTimeout    = 10 * time.Second
	answerBytesMax    = 64 << 10
	assertionLifetime = time.Hour
	renewBefore       = 5 * time.Minute
)

// ErrGone says no install takes the token: the app was uninstalled, or the token was never one FCM issued. The
// registration holding it is dropped.
var ErrGone = errors.New("no install takes this FCM token")

// Sender rings FCM tokens as one Firebase project's service account.
type Sender struct {
	project, email, tokenURI string
	signer                   jose.Signer
	client                   *http.Client

	// mu is held through a token exchange: a send that needs the token meanwhile waits for it, and never exchanges
	// beside it.
	mu      sync.Mutex
	access  string
	expires time.Time // when access must be renewed; zero before the first exchange that succeeded
}

// New returns a Sender for the project fcm configures, which reaches Google through client. config.Load has refused
// a key file whose key is not RSA in PEM-encoded PKCS #8, so New fails only on a Config that Load did not make.
func New(fcm config.FCM, client *http.Client) (*Sender, error) {
	key, err := parseKey(fcm.Account.Key)
	if err != nil {
		return nil, err
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: key},
		(&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		return nil, fmt.Errorf("fcm: %w", err)
	}
	return &Sender{
		project: fcm.ProjectID, email: fcm.Account.Email, tokenURI: TokenURI, signer: signer, client: client,
	}, nil
}

// parseKey is the service account's key's one consumer (scope.Encoders): it reads the RSA key from its PEM-encoded
// PKCS #8, which the signer then holds. Its errors name no part of the key.
func parseKey(secret sensitive.Secret) (*rsa.PrivateKey, error) {
	block, _ := pem.Decode([]byte(sensitive.RevealSecret(secret)))
	if block == nil {
		return nil, errors.New("fcm: no PEM-encoded key")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, errors.New("fcm: the key is not PKCS #8")
	}
	key, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return nil, errors.New("fcm: the key is not RSA")
	}
	return key, nil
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
// the token.
func (s *Sender) Send(ctx context.Context, token, collapse string, bell *apiv1.Doorbell) error {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	access, err := s.token(ctx)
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
	req.Header.Set("Authorization", "Bearer "+access)
	req.Header.Set("Content-Type", "application/json")
	status, answer, err := s.do(req)
	switch {
	case err != nil:
		return err
	case status == http.StatusOK:
		return nil
	case status == http.StatusNotFound, status == http.StatusBadRequest && namesToken(answer):
		return ErrGone
	case status == http.StatusUnauthorized:
		s.forget(access)
	}
	return fmt.Errorf("fcm: a send answered %d", status)
}

// detail is one detail of a refusal: its type, and, in a google.rpc.BadRequest, the fields the request got wrong.
type detail struct {
	Type       string `json:"@type"`
	Violations []struct {
		Field string `json:"field"`
	} `json:"fieldViolations"`
}

// namesToken reports whether a 400's answer says the token is what FCM refused: a google.rpc.BadRequest detail
// whose field violations all name message.token. Only that is read of the answer.
func namesToken(answer []byte) bool {
	var refused struct {
		Error struct {
			Details []detail `json:"details"`
		} `json:"error"`
	}
	if json.Unmarshal(answer, &refused) != nil {
		return false
	}
	for _, d := range refused.Error.Details {
		if d.Type != "type.googleapis.com/google.rpc.BadRequest" || len(d.Violations) == 0 {
			continue
		}
		token := true
		for _, v := range d.Violations {
			token = token && v.Field == "message.token"
		}
		if token {
			return true
		}
	}
	return false
}

// token returns an access token, exchanging a new assertion for one when there is none or it is due for renewal.
func (s *Sender) token(ctx context.Context) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	if s.access != "" && now.Before(s.expires) {
		return s.access, nil
	}
	assertion, err := jwt.Signed(s.signer).Claims(jwt.Claims{
		Issuer: s.email, Audience: jwt.Audience{s.tokenURI},
		IssuedAt: jwt.NewNumericDate(now), Expiry: jwt.NewNumericDate(now.Add(assertionLifetime)),
	}).Claims(map[string]any{"scope": Scope}).Serialize()
	if err != nil {
		return "", err
	}
	form := url.Values{"grant_type": {"urn:ietf:params:oauth:grant-type:jwt-bearer"}, "assertion": {assertion}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.tokenURI, strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	status, answer, err := s.do(req)
	if err != nil {
		return "", err
	}
	if status != http.StatusOK {
		return "", fmt.Errorf("fcm: the token endpoint answered %d", status)
	}
	var granted struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int64  `json:"expires_in"`
	}
	decoded := json.Unmarshal(answer, &granted)
	lifetime := time.Duration(granted.ExpiresIn) * time.Second
	if decoded != nil || granted.AccessToken == "" || lifetime <= renewBefore {
		return "", errors.New("fcm: the token endpoint's answer holds no access token and lifetime")
	}
	s.access, s.expires = granted.AccessToken, now.Add(lifetime-renewBefore)
	return s.access, nil
}

// forget drops access, which FCM refused, unless a later exchange has replaced it, so the next send exchanges anew.
func (s *Sender) forget(access string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.access == access {
		s.access = ""
	}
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
