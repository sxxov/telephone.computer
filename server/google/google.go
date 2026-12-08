// Package google is the one source of the server's Google access tokens (RFC §8.3): a service account signs an
// assertion with its key, and Google's token endpoint gives an access token for it, which Tokens holds until a minute
// before it ends. It is a boundary, since the endpoint's answer enters here: an answer is refused whole unless it is a
// 200 of at most answerBytesMax that decodes, holding an access token of printable ASCII and a lifetime over the
// renewal margin, and a refusal names the status alone. It holds tokens only: the calls a token pays for, and their
// answers, stay in their callers (billing's Play, the FCM sender).
package google

import (
	"context"
	"crypto/rsa"
	"encoding/json"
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

	"telephone.computer/server/config"
	"telephone.computer/shared/sensitive"
)

// TokenURI is Google's token endpoint, which gives a service account's access tokens for its assertions.
const TokenURI = "https://oauth2.googleapis.com/token"

// How Tokens talks to Google. An exchange waits requestTimeout at most and reads answerBytesMax of an answer at most.
// An assertion is valid for assertionLifetime, the most Google takes. A token is held for its lifetime, heldMax at
// most, less renewBefore, so none is sent as it ends; an answer whose lifetime is renewBefore or less is refused, since
// every call would exchange anew.
const (
	requestTimeout    = 10 * time.Second
	answerBytesMax    = 64 << 10
	assertionLifetime = time.Hour
	heldMax           = time.Hour
	renewBefore       = time.Minute
)

// Tokens gives one service account's access tokens for one scope.
type Tokens struct {
	account config.ServiceAccount
	scope   string
	client  *http.Client

	// mu is held through an exchange: a call that needs the token meanwhile waits for it, and never exchanges beside
	// it.
	mu      sync.Mutex
	held    sensitive.Secret
	renewAt time.Time // when held must be renewed; zero while none is held
}

// New returns the access tokens account is given for scope, from Google's token endpoint, reached through client.
func New(account config.ServiceAccount, scope string, client *http.Client) *Tokens {
	return &Tokens{account: account, scope: scope, client: client}
}

// FetchToken returns the access token held, or, when none is held or it is due for renewal, exchanges a new assertion
// for one. Its error quotes nothing of an answer.
func (t *Tokens) FetchToken(ctx context.Context) (sensitive.Secret, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := time.Now()
	if now.Before(t.renewAt) {
		return t.held, nil
	}
	assertion, err := t.signAssertion(now)
	if err != nil {
		return sensitive.Secret{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	form := url.Values{"grant_type": {"urn:ietf:params:oauth:grant-type:jwt-bearer"}, "assertion": {assertion}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, TokenURI, strings.NewReader(form.Encode()))
	if err != nil {
		return sensitive.Secret{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := t.client.Do(req)
	if err != nil {
		return sensitive.Secret{}, err
	}
	answer, err := io.ReadAll(io.LimitReader(res.Body, answerBytesMax+1))
	if err := errors.Join(err, res.Body.Close()); err != nil {
		return sensitive.Secret{}, err
	}
	var granted struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int64  `json:"expires_in"`
	}
	if res.StatusCode != http.StatusOK || len(answer) > answerBytesMax || json.Unmarshal(answer, &granted) != nil ||
		!isPrintable(granted.AccessToken) || granted.ExpiresIn <= int64(renewBefore/time.Second) {
		return sensitive.Secret{}, fmt.Errorf("google: the token endpoint answered %d without a token to hold",
			res.StatusCode)
	}
	token := sensitive.NewSecret(granted.AccessToken)
	held := time.Duration(min(granted.ExpiresIn, int64(heldMax/time.Second))) * time.Second
	t.held, t.renewAt = token, now.Add(held-renewBefore)
	return t.held, nil
}

// Forget drops the token held, which a call it paid for was refused for, so the next FetchToken exchanges anew. A call
// still in flight with a token another refusal dropped costs one more exchange.
func (t *Tokens) Forget() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.held, t.renewAt = sensitive.Secret{}, time.Time{}
}

// isPrintable reports whether token is an access token's bytes: at least one, each printable ASCII (0x21 to 0x7E), so
// it goes into an Authorization header as it is.
func isPrintable(token string) bool {
	for i := range len(token) {
		if token[i] < 0x21 || token[i] > 0x7E {
			return false
		}
	}
	return token != ""
}

// signAssertion returns the service account's assertion at now for the token endpoint: a JWT its key signs (RS256),
// from the account, to the endpoint, asking for scope, for assertionLifetime. The key is parsed, and its signer made,
// for each assertion, so neither outlives the call.
func (t *Tokens) signAssertion(now time.Time) (string, error) {
	key, err := parseKey(t.account.Key)
	if err != nil {
		return "", err
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: key}, (&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		return "", errKey
	}
	assertion, err := jwt.Signed(signer).Claims(map[string]any{
		"iss": t.account.Email, "scope": t.scope, "aud": TokenURI, "iat": now.Unix(),
		"exp": now.Add(assertionLifetime).Unix(),
	}).Serialize()
	if err != nil {
		return "", errKey
	}
	return assertion, nil
}

// errKey is the one refusal of a key that does not sign, whatever the parser or signer said, so none of their text
// reaches an error.
var errKey = errors.New("google: the service account's key does not sign")

// parseKey is the RSA key secret holds, which server/config.Load checked at boot (config.ParsePrivateKey), so it parses.
// It is the service account's key's one consumer (scope.Encoders), the one place it is revealed.
func parseKey(secret sensitive.Secret) (*rsa.PrivateKey, error) {
	parsed, err := config.ParsePrivateKey(sensitive.RevealSecret(secret))
	key, ok := parsed.(*rsa.PrivateKey)
	if err != nil || !ok {
		return nil, errKey
	}
	return key, nil
}
