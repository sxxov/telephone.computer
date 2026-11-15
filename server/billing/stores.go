package billing

import (
	"context"
	"crypto/ecdsa"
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

// Where the stores' APIs are. The App Store Server API has a production and a sandbox host; a transaction bought in
// TestFlight or App Review is known to the sandbox alone, so production is asked first, as Apple advises.
const (
	AppStoreProduction = "https://api.storekit.itunes.apple.com"
	AppStoreSandbox    = "https://api.storekit-sandbox.itunes.apple.com"
	PlayAPI            = "https://androidpublisher.googleapis.com"
	GoogleTokens       = "https://oauth2.googleapis.com/token"
)

// How the stores' APIs are called. A call is a signed read the store answers in well under a second, and a longer wait
// only holds a recheck, or a webhook whose store retries, open. An App Store token lives as long as one call needs;
// Apple allows an hour. A Play access token is asked for an hour, and asked again a minute before it ends.
const (
	storeTimeout     = 10 * time.Second
	answerBytesMax   = 1 << 20
	appStoreTokenTTL = 5 * time.Minute
	playTokenTTL     = time.Hour
	playTokenRenew   = time.Minute
)

// playScope is the OAuth scope of the Play Developer API.
const playScope = "https://www.googleapis.com/auth/androidpublisher"

// ErrStoreUnavailable is no refusal: the store's API could not be reached or did not answer as it should, so the
// subscription is asked about again later.
var ErrStoreUnavailable = errors.New("the store's API did not answer")

// appStoreAPI asks the App Store Server API about subscriptions, as the owner's App Store Connect key.
type appStoreAPI struct {
	client                    *http.Client
	bundleID, keyID, issuerID string
	key                       sensitive.Secret
}

// appleAnswer is the App Store Server API's answer for one subscription: Apple's signed records of its latest
// transaction and its renewal, which the caller verifies, and Apple's status.
type appleAnswer struct {
	SignedTransactionInfo string `json:"signedTransactionInfo"`
	SignedRenewalInfo     string `json:"signedRenewalInfo"`
	Status                int    `json:"status"`
	OriginalTransactionID string `json:"originalTransactionId"`
}

// status is Apple's answer for the subscription original names, from production or else the sandbox, and false
// when neither knows it.
func (a *appStoreAPI) status(ctx context.Context, original string) (appleAnswer, bool, error) {
	for _, host := range []string{AppStoreProduction, AppStoreSandbox} {
		answer, found, err := a.ask(ctx, host, original)
		if err != nil || found {
			return answer, found, err
		}
	}
	return appleAnswer{}, false, nil
}

func (a *appStoreAPI) ask(ctx context.Context, host, original string) (appleAnswer, bool, error) {
	token, err := a.token(time.Now())
	if err != nil {
		return appleAnswer{}, false, err
	}
	body, status, err := call(ctx, a.client, http.MethodGet, host+"/inApps/v1/subscriptions/"+url.PathEscape(original),
		sensitive.NewSecret(token), "", nil)
	switch {
	case err != nil:
		return appleAnswer{}, false, err
	case status == http.StatusNotFound:
		return appleAnswer{}, false, nil
	case status != http.StatusOK:
		return appleAnswer{}, false, fmt.Errorf("%w: the App Store Server API answered %d", ErrStoreUnavailable, status)
	}
	var groups struct {
		Data []struct {
			LastTransactions []appleAnswer `json:"lastTransactions"`
		} `json:"data"`
	}
	if json.Unmarshal(body, &groups) != nil {
		return appleAnswer{}, false, fmt.Errorf("%w: the App Store Server API's answer is not its shape", ErrStoreUnavailable)
	}
	for _, g := range groups.Data {
		for _, last := range g.LastTransactions {
			if last.OriginalTransactionID == original {
				return last, true, nil
			}
		}
	}
	return appleAnswer{}, false, nil
}

// token is the App Store Server API's bearer token at now: a JWT the App Store Connect key signs (ES256), naming the
// key, its issuer and the app.
func (a *appStoreAPI) token(now time.Time) (string, error) {
	key, err := parseKey[*ecdsa.PrivateKey](a.key)
	if err != nil {
		return "", err
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.ES256, Key: key},
		(&jose.SignerOptions{}).WithType("JWT").WithHeader("kid", a.keyID))
	if err != nil {
		return "", err
	}
	return jwt.Signed(signer).Claims(map[string]any{
		"iss": a.issuerID, "iat": now.Unix(), "exp": now.Add(appStoreTokenTTL).Unix(), "aud": "appstoreconnect-v1",
		"bid": a.bundleID,
	}).Serialize()
}

// playAPI reads subscription purchases from the Play Developer API, as the owner's service account.
type playAPI struct {
	client               *http.Client
	packageName, account string
	key                  sensitive.Secret
	mu                   sync.Mutex
	accessToken          sensitive.Secret
	accessTokenRenewsAt  time.Time
}

// purchase is Play's subscriptionsv2 answer for token, and false when Play knows no such token: one malformed, made
// up, or expired for good, which Play forgets 60 days after it ends.
func (p *playAPI) purchase(ctx context.Context, token string) ([]byte, bool, error) {
	access, err := p.access(ctx)
	if err != nil {
		return nil, false, err
	}
	body, status, err := call(ctx, p.client, http.MethodGet, PlayAPI+"/androidpublisher/v3/applications/"+
		url.PathEscape(p.packageName)+"/purchases/subscriptionsv2/tokens/"+url.PathEscape(token),
		access, "", nil)
	switch {
	case err != nil:
		return nil, false, err
	case status == http.StatusOK:
		return body, true, nil
	case status == http.StatusBadRequest || status == http.StatusNotFound || status == http.StatusGone:
		return nil, false, nil
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		// The access token, or the account's access to the app, is wrong: ask for a new token next time.
		p.mu.Lock()
		p.accessTokenRenewsAt = time.Time{}
		p.mu.Unlock()
	}
	return nil, false, fmt.Errorf("%w: the Play Developer API answered %d", ErrStoreUnavailable, status)
}

// access is an access token for the Play Developer API: the one held, until a minute before it ends, or a new one
// Google's token endpoint gives for an assertion the service account signs. Calls that need one meanwhile wait for
// it.
func (p *playAPI) access(ctx context.Context) (sensitive.Secret, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	if now.Before(p.accessTokenRenewsAt) {
		return p.accessToken, nil
	}
	assertion, err := p.assertion(now)
	if err != nil {
		return sensitive.Secret{}, err
	}
	form := url.Values{"grant_type": {"urn:ietf:params:oauth:grant-type:jwt-bearer"}, "assertion": {assertion}}
	body, status, err := call(ctx, p.client, http.MethodPost, GoogleTokens, sensitive.Secret{}, "application/x-www-form-urlencoded",
		strings.NewReader(form.Encode()))
	if err != nil {
		return sensitive.Secret{}, err
	}
	var answer struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int64  `json:"expires_in"`
	}
	if status != http.StatusOK || json.Unmarshal(body, &answer) != nil || answer.AccessToken == "" ||
		answer.ExpiresIn <= 0 {
		return sensitive.Secret{}, fmt.Errorf("%w: Google's token endpoint answered %d", ErrStoreUnavailable, status)
	}
	p.accessToken = sensitive.NewSecret(answer.AccessToken)
	p.accessTokenRenewsAt = now.Add(time.Duration(answer.ExpiresIn)*time.Second - playTokenRenew)
	return p.accessToken, nil
}

// assertion is the service account's assertion at now for Google's token endpoint: a JWT its key signs (RS256),
// asking for the Play Developer API's scope.
func (p *playAPI) assertion(now time.Time) (string, error) {
	key, err := parseKey[*rsa.PrivateKey](p.key)
	if err != nil {
		return "", err
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: key}, (&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		return "", err
	}
	return jwt.Signed(signer).Claims(map[string]any{
		"iss": p.account, "scope": playScope, "aud": GoogleTokens, "iat": now.Unix(),
		"exp": now.Add(playTokenTTL).Unix(),
	}).Serialize()
}

// errKey is parseKey's one refusal, whatever the parser said, so none of x509's or asn1's text reaches a client.
var errKey = errors.New("the store's key is not the kind its store signs with")

// parseKey is the key secret holds, which server/config.Load checked at boot is its store's kind (config.PrivateKey),
// so it parses. The key is parsed for each use, so no parsed key, which prints its private numbers, outlives the call.
// It is the store keys' one consumer (scope.Encoders), the one place billing reveals them.
func parseKey[K any](secret sensitive.Secret) (K, error) {
	parsed, err := config.PrivateKey(sensitive.RevealSecret(secret))
	key, ok := parsed.(K)
	if err != nil || !ok {
		return key, errKey
	}
	return key, nil
}

// call sends one request to a store's API, with bearer unless it is empty, within storeTimeout, and returns its status
// and at most answerBytesMax of its body. A network failure, or a status of 429 or 5xx, which the store answers while
// it is overloaded or down, is ErrStoreUnavailable.
func call(ctx context.Context, client *http.Client, method, target string, bearer sensitive.Secret, contentType string,
	body io.Reader,
) ([]byte, int, error) {
	ctx, cancel := context.WithTimeout(ctx, storeTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, target, body)
	if err != nil {
		return nil, 0, err
	}
	if bearer.Len() > 0 {
		authorize(req, bearer)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("%w: %w", ErrStoreUnavailable, err)
	}
	answer, err := io.ReadAll(io.LimitReader(res.Body, answerBytesMax+1))
	if err := errors.Join(err, res.Body.Close()); err != nil {
		return nil, 0, fmt.Errorf("%w: %w", ErrStoreUnavailable, err)
	}
	if res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= http.StatusInternalServerError ||
		len(answer) > answerBytesMax {
		return nil, 0, fmt.Errorf("%w: it answered %d", ErrStoreUnavailable, res.StatusCode)
	}
	return answer, res.StatusCode, nil
}

// authorize gives req bearer, a store API's token, as its Authorization header. It is the tokens' one consumer
// (scope.Encoders), the one place billing reveals one.
func authorize(req *http.Request, bearer sensitive.Secret) {
	req.Header.Set("Authorization", "Bearer "+sensitive.RevealSecret(bearer))
}
