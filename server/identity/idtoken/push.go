package idtoken

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// ErrPushAccount is why a push token from Google does not pass: it names another service account than the push
// subscription's, or one whose email Google has not verified.
var ErrPushAccount = errors.New("the push token is not from the push subscription's service account")

// Pushes checks the token Pub/Sub signs each push to an authenticated push subscription with: a Google ID token whose
// audience is the subscription's and whose email is the service account the subscription pushes as. Google signs it
// with the keys it signs sign-in tokens with, which Pushes fetches as Checker does.
type Pushes struct {
	provider provider
	account  string
}

// NewPushes returns the check of the pushes of the Play push subscription cfg names, which fetches Google's keys
// through client and logs a fetch that fails through logger.
func NewPushes(cfg config.Play, client *http.Client, logger *slog.Logger) *Pushes {
	keys := newKeySet(apiv1.Provider_PROVIDER_GOOGLE, GoogleKeys, client, logger)
	return &Pushes{
		provider: provider{
			issuers: googleIssuers, audiences: jwt.Audience{cfg.PushAudience}, algorithm: jose.RS256, key: keys.key,
		},
		account: cfg.PushAccount,
	}
}

// pushClaims are the claims Pushes reads.
type pushClaims struct {
	jwt.Claims
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
}

// Check reports whether authorization, the value of a push's Authorization header, carries Pub/Sub's token for the
// subscription at now. Its error is one of the Err values, ErrUnavailable among them, or, for a key the fresh set of
// Google's keys lacks, a refusal wrapping ErrUnknownKey.
func (p *Pushes) Check(ctx context.Context, authorization string, now time.Time) error {
	token, ok := strings.CutPrefix(authorization, "Bearer ")
	if !ok {
		return ErrMalformed
	}
	tok, err := jwt.ParseSigned(token, []jose.SignatureAlgorithm{p.provider.algorithm})
	if err != nil || len(tok.Headers) != 1 {
		return ErrMalformed
	}
	key, err := p.provider.key(ctx, tok.Headers[0].KeyID)
	if err != nil {
		return err
	}
	var cl pushClaims
	if tok.Claims(key, &cl) != nil {
		return ErrSignature
	}
	if err := p.provider.registered(cl.Claims, now); err != nil {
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
