package oidc

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	"telephone.computer/shared/sensitive"
)

// ErrPushAccount is why a push token from Google does not pass: it names another service account than the push
// subscription's, or one whose email Google has not verified.
var ErrPushAccount = errors.New("the push token is not from the push subscription's service account")

// PushChecker checks the token Pub/Sub signs each push to an authenticated push subscription with: a Google ID token
// whose audience is the subscription's and whose email is the service account the subscription pushes as. Google signs
// it with the keys it signs sign-in tokens with.
type PushChecker struct {
	provider provider
	account  string
}

// BuildPushChecker returns the check of the pushes of the Play push subscription cfg names, through c's copy of
// Google's keys, which a Google sign-in shares.
func (c *Checker) BuildPushChecker(cfg config.PlayStore) *PushChecker {
	return &PushChecker{
		provider: provider{
			issuers: googleIssuers, audiences: jwt.Audience{cfg.PushAudience}, algorithm: jose.RS256, key: c.google.findKey,
		},
		account: cfg.PushAccount,
	}
}

// pushClaims are the claims PushChecker reads.
type pushClaims struct {
	jwt.Claims
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
}

// Check reports whether a push's header carries Pub/Sub's token for the subscription at now, as a bearer token in
// its Authorization: a credential, so it is a Secret from the moment Check reads it until decode reveals it. Its error
// is one of the Err values, ErrUnavailable among them.
func (p *PushChecker) Check(ctx context.Context, header http.Header, now time.Time) error {
	token, ok := strings.CutPrefix(header.Get("Authorization"), "Bearer ")
	if !ok {
		return ErrMalformed
	}
	var cl pushClaims
	if err := p.provider.decode(ctx, sensitive.NewSecret(token), now, &cl, &cl.Claims); err != nil {
		return err
	}
	if cl.IssuedAt == nil {
		return ErrIssuedAt
	}
	if cl.Email != p.account || !cl.EmailVerified {
		return ErrPushAccount
	}
	return nil
}
