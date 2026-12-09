package oidc

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/shared/google"
)

const (
	requestTimeout = 20 * time.Second
	// Google also sends an access token and expiry, which the core doesn't use.
	answerBytesMax = 64 << 10
)

func (c *Client) ExchangeGoogleCode(ctx context.Context, clientID, redirectURI, code, verifier string) (
	idToken, givenName string, err error,
) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	form := url.Values{
		"client_id":     {clientID},
		"redirect_uri":  {redirectURI},
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"code_verifier": {verifier},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, google.TokenURI, strings.NewReader(form.Encode()))
	if err != nil {
		return "", "", ErrUnreachable
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	// A single round trip leaves every redirect, even a malformed Location, as the provider's refusal.
	res, err := c.transport.RoundTrip(req)
	if err != nil {
		return "", "", ErrUnreachable
	}
	var body []byte
	if res.StatusCode == http.StatusOK {
		body, err = io.ReadAll(io.LimitReader(res.Body, answerBytesMax+1))
	}
	err = errors.Join(err, res.Body.Close())
	if err != nil || ctx.Err() != nil {
		return "", "", ErrUnreachable
	}
	refusal := Refusal{status: res.StatusCode}
	if res.StatusCode != http.StatusOK {
		return "", "", refusal
	}
	var answer struct {
		IDToken string `json:"id_token"`
	}
	if len(body) > answerBytesMax || json.Unmarshal(body, &answer) != nil || answer.IDToken == "" {
		return "", "", refusal
	}
	token, err := jwt.ParseSigned(answer.IDToken, []jose.SignatureAlgorithm{jose.RS256})
	if err != nil {
		return "", "", refusal
	}
	// Only the server verifies identity and nonce. The name is a prefill that Finish reveals after SignIn succeeds.
	var claims struct {
		GivenName string `json:"given_name"`
	}
	if err := token.UnsafeClaimsWithoutVerification(&claims); err != nil {
		return "", "", refusal
	}
	return answer.IDToken, claims.GivenName, nil
}

// ReadGoogleCallback binds the provider's answer to the pending attempt before interpreting a code or cancellation.
func ReadGoogleCallback(callback, redirectURI, state string) (string, error) {
	redirect, rawQuery, _ := strings.Cut(callback, "?")
	if redirect != redirectURI || strings.Contains(rawQuery, "#") {
		return "", ErrInvalidCallback
	}
	query, err := url.ParseQuery(rawQuery)
	if err != nil || len(query["state"]) != 1 || query.Get("state") != state {
		return "", ErrInvalidCallback
	}
	if providerError := query["error"]; len(providerError) != 0 {
		if len(providerError) == 1 && providerError[0] == "access_denied" && !query.Has("code") {
			return "", ErrCanceled
		}
		return "", ErrInvalidCallback
	}
	code := query.Get("code")
	if len(query["code"]) != 1 || code == "" {
		return "", ErrInvalidCallback
	}
	return code, nil
}
