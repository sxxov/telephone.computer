package billing

import (
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	"telephone.computer/server/google"
	"telephone.computer/shared/sensitive"
)

// Where the stores' APIs are. The App Store Server API has a production and a sandbox host; a transaction bought in
// TestFlight or App Review is known to the sandbox alone, so production is asked first, as Apple advises.
const (
	AppStoreProduction = "https://api.storekit.itunes.apple.com"
	AppStoreSandbox    = "https://api.storekit-sandbox.itunes.apple.com"
	PlayStoreAPI       = "https://androidpublisher.googleapis.com"
)

// How the stores' APIs are called. A call is a signed read the store answers in well under a second, and a longer wait
// only holds a recheck, or a webhook whose store retries, open. An App Store token lives as long as one call needs;
// Apple allows an hour. A Play access token is server/google's.
const (
	storeTimeout     = 10 * time.Second
	answerBytesMax   = 1 << 20
	appStoreTokenTTL = 5 * time.Minute
)

// playStoreScope is the OAuth scope of the Play Developer API, which the service account's access tokens are asked for.
const playStoreScope = "https://www.googleapis.com/auth/androidpublisher"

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

// fetchStatus returns Apple's answer for the subscription original names, from production or else the sandbox, and
// false when neither knows it.
func (a *appStoreAPI) fetchStatus(ctx context.Context, original string) (appleAnswer, bool, error) {
	for _, host := range []string{AppStoreProduction, AppStoreSandbox} {
		answer, found, err := a.askHost(ctx, host, original)
		if err != nil || found {
			return answer, found, err
		}
	}
	return appleAnswer{}, false, nil
}

func (a *appStoreAPI) askHost(ctx context.Context, host, original string) (appleAnswer, bool, error) {
	token, err := a.signToken(time.Now())
	if err != nil {
		return appleAnswer{}, false, err
	}
	body, status, err := callStoreAPI(ctx, a.client, host+"/inApps/v1/subscriptions/"+url.PathEscape(original),
		sensitive.NewSecret(token))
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

// signToken returns the App Store Server API's bearer token at now: a JWT the App Store Connect key signs (ES256),
// naming the key, its issuer and the app.
func (a *appStoreAPI) signToken(now time.Time) (string, error) {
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

// playStoreAPI reads subscription purchases from the Play Developer API, with the owner's service account's tokens.
type playStoreAPI struct {
	client      *http.Client
	packageName string
	tokens      *google.Tokens
}

// readPurchase is Play's subscriptionsv2 answer for token, and false when Play knows no such token: one malformed, made
// up, or expired for good, which Play forgets 60 days after it ends.
func (p *playStoreAPI) readPurchase(ctx context.Context, token string) ([]byte, bool, error) {
	access, err := p.tokens.FetchToken(ctx)
	if err != nil {
		return nil, false, fmt.Errorf("%w: %w", ErrStoreUnavailable, err)
	}
	body, status, err := callStoreAPI(ctx, p.client, PlayStoreAPI+"/androidpublisher/v3/applications/"+
		url.PathEscape(p.packageName)+"/purchases/subscriptionsv2/tokens/"+url.PathEscape(token), access)
	switch {
	case err != nil:
		return nil, false, err
	case status == http.StatusOK:
		return body, true, nil
	case status == http.StatusBadRequest || status == http.StatusNotFound || status == http.StatusGone:
		return nil, false, nil
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		// The access token, or the account's access to the app, is wrong: ask for a new token next time. Both
		// statuses are about our bearer, since the URL names our package.
		p.tokens.Forget()
	}
	return nil, false, fmt.Errorf("%w: the Play Developer API answered %d", ErrStoreUnavailable, status)
}

// errKey is parseKey's one refusal, whatever the parser said, so none of x509's or asn1's text reaches a client.
var errKey = errors.New("the store's key is not the kind its store signs with")

// parseKey is the key secret holds, which server/config.Load checked at boot is its store's kind
// (config.ParsePrivateKey), so it parses. The key is parsed for each use, so no parsed key, which prints its private
// numbers, outlives the call. It is the App Store key's one consumer (scope.Encoders), the one place billing reveals
// it; the Play service account's key is server/google's.
func parseKey[K any](secret sensitive.Secret) (K, error) {
	parsed, err := config.ParsePrivateKey(sensitive.RevealSecret(secret))
	key, ok := parsed.(K)
	if err != nil || !ok {
		return key, errKey
	}
	return key, nil
}

// callStoreAPI sends one read to a store's API, with bearer, within storeTimeout, and returns its status and at most
// answerBytesMax of its body. A network failure, or a status of 429 or 5xx, which the store answers while it is
// overloaded or down, is ErrStoreUnavailable.
func callStoreAPI(ctx context.Context, client *http.Client, target string, bearer sensitive.Secret) (
	[]byte, int, error,
) {
	ctx, cancel := context.WithTimeout(ctx, storeTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, 0, err
	}
	authorize(req, bearer)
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
