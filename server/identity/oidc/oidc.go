// Package oidc checks the ID tokens identity providers sign (RFC §7.7): Sign in with Apple's and Google's, whose
// signing keys each provider publishes as a JWKS, and the dev provider's, which a dev or staging server's
// configuration names the key of. A token passes when its signature verifies with its provider's key, and its issuer,
// audience, time claims and nonce are what the server expects. go-jose checks the audience and the time claims it
// carries; Check adds what go-jose leaves optional or does not know. That the nonce is accepted once is the caller's
// to record, until the time Check returns; a server restored from its backup, which lost the nonces taken after its
// last copy, refuses every token issued before the restore. A refusal's text names what failed and quotes nothing of
// the token.
package oidc

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"time"

	"connectrpc.com/connect"
	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/server/config"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// MaxAge is how long after it was issued a token signs in, which bounds how long its nonce is kept.
const MaxAge = 5 * time.Minute

// leeway is the clock skew allowed between a provider and the server, either way.
const leeway = 30 * time.Second

// The dev provider's tokens name this issuer and this audience.
const (
	DevIssuer   = "telephone.computer/dev"
	DevAudience = "telephone.computer"
)

// Where Apple and Google publish their signing keys, and below, the issuers their tokens name.
const (
	AppleKeys  = "https://appleid.apple.com/auth/keys"
	GoogleKeys = "https://www.googleapis.com/oauth2/v3/certs"
)

var (
	appleIssuers  = []string{"https://appleid.apple.com"}
	googleIssuers = []string{"https://accounts.google.com", "accounts.google.com"}
)

// Why a token does not pass. Each text names the check alone.
var (
	ErrNotOffered  = errors.New("this server does not offer that provider")
	ErrMalformed   = errors.New("the ID token is not a JWT signed as its provider signs")
	ErrUnknownKey  = errors.New("the ID token names a key its provider does not sign with")
	ErrSignature   = errors.New("the ID token's signature does not verify")
	ErrIssuer      = errors.New("the ID token's issuer is not its provider")
	ErrAudience    = errors.New("the ID token is for another app")
	ErrNotYetValid = errors.New("the ID token is not valid yet")
	ErrExpired     = errors.New("the ID token has expired")
	ErrIssuedAt    = errors.New("the ID token's issue time is missing, ahead, or too long ago")
	ErrNonce       = errors.New("the ID token does not carry the digest of the nonce")
	ErrSubject     = errors.New("the ID token names no account")
	// ErrUnavailable is no refusal: the provider's keys are out of reach, so the token cannot be checked yet.
	ErrUnavailable = errors.New("the provider's signing keys are out of reach")
)

// Identity is who a token names, and how long its nonce must stay taken.
type Identity struct {
	// Subject is the provider's id for the account: the caller digests it before keeping it.
	Subject string
	// Nonce is the token's nonce claim, the digest of the nonce the device made.
	Nonce string
	// Until is when the token stops passing the checks, so no copy of it could sign in after.
	Until time.Time
	// Email is the account's email address, when the provider says it verified it; empty otherwise. An invite by email
	// is matched to it (SP-5).
	Email string
}

// CheckValidAt refuses the token, as Check refuses an expired one, once now is past Until: a later clock reading than
// Check's, such as the one a sign-in makes once it holds the writer that takes the nonce. Until then it is nil.
func (i Identity) CheckValidAt(now time.Time) error {
	if now.After(i.Until) {
		return refuse(ErrExpired)
	}
	return nil
}

// Checker checks the tokens of the providers a server offers.
type Checker struct {
	providers map[apiv1.Provider]provider
	// google is Google's published keys, which its sign-in tokens and Pub/Sub's push tokens (PushChecker) share,
	// fetched once a check needs them.
	google *keySet
	// issuedAfter, unless zero, is the earliest issue time a token may carry: one issued earlier may have signed in on
	// the host before a restore, which lost its nonce.
	issuedAfter time.Time
}

type provider struct {
	issuers   []string
	audiences jwt.Audience
	algorithm jose.SignatureAlgorithm
	// key fetches the public key a token names; or, when nil, the provider signs with secret, the development
	// provider's key, which stays a Secret in the Checker until decode reveals it.
	key    func(ctx context.Context, kid string) (any, error)
	secret sensitive.Secret
}

// New returns a Checker for the providers cfg offers, which fetches Apple's and Google's keys through client and logs a
// fetch that fails through logger. It holds Google's keys whether or not it offers Google sign-in, for PushChecker.
// Unless restored is zero, the time the data directory was last restored from its backup (replica.ReadRestoredMarker),
// it refuses every token issued before then, give or take the leeway: the lost host may have taken its nonce after the
// last copy, so the restored server would take it again (RFC §7.2).
func New(cfg config.Identity, restored time.Time, client *http.Client, logger *slog.Logger) *Checker {
	c := &Checker{
		providers: map[apiv1.Provider]provider{},
		google:    newKeySet(apiv1.Provider_PROVIDER_GOOGLE, GoogleKeys, client, logger),
	}
	if !restored.IsZero() {
		c.issuedAfter = restored.Add(leeway)
	}
	if len(cfg.Apple) > 0 {
		keys := newKeySet(apiv1.Provider_PROVIDER_APPLE, AppleKeys, client, logger)
		c.providers[apiv1.Provider_PROVIDER_APPLE] = provider{
			issuers: appleIssuers, audiences: cfg.Apple, algorithm: jose.RS256, key: keys.findKey,
		}
	}
	if len(cfg.Google) > 0 {
		c.providers[apiv1.Provider_PROVIDER_GOOGLE] = provider{
			issuers: googleIssuers, audiences: cfg.Google, algorithm: jose.RS256, key: c.google.findKey,
		}
	}
	if cfg.DevKey.CountBytes() > 0 {
		c.providers[apiv1.Provider_PROVIDER_DEV] = provider{
			issuers: []string{DevIssuer}, audiences: []string{DevAudience}, algorithm: jose.HS256, secret: cfg.DevKey,
		}
	}
	return c
}

// ListOffered returns the providers c checks the tokens of, in the enum's order.
func (c *Checker) ListOffered() []apiv1.Provider {
	return slices.Sorted(maps.Keys(c.providers))
}

// claims are the claims Check reads.
type claims struct {
	jwt.Claims
	Nonce         string   `json:"nonce"`
	Email         string   `json:"email,omitempty"`
	EmailVerified verified `json:"email_verified,omitempty"`
}

// verified is an email_verified claim: true when the provider verified the token's email. Google writes it as a JSON
// bool, and Apple as the string "true" or "false"; any other value is false.
type verified bool

// UnmarshalJSON reads either form.
func (v *verified) UnmarshalJSON(b []byte) error {
	*v = verified(string(b) == "true" || string(b) == `"true"`)
	return nil
}

// Check returns who token names, when it passes every check for provider at now, as the token of the device that
// made nonce. A token that does not pass is refused with a *connect.Error of its own, Unauthenticated, wrapping the
// Err value of the check it failed, whose text alone the client reads; the provider's keys out of reach answer
// ErrUnavailable itself, which is no refusal.
func (c *Checker) Check(ctx context.Context, p apiv1.Provider, token, nonce sensitive.Secret, now time.Time) (Identity,
	error) {
	prov, ok := c.providers[p]
	if !ok {
		return Identity{}, refuse(ErrNotOffered)
	}
	return verify(ctx, prov, token, nonce, now, c.issuedAfter)
}

// verify is Check's check of a token of a provider the server offers, at now, which refuses one issued before
// issuedAfter (the Checker's). It is the nonce's one consumer (scope.Encoders), the one place the package reveals it.
func verify(ctx context.Context, prov provider, token, nonce sensitive.Secret, now, issuedAfter time.Time) (Identity,
	error) {
	var cl claims
	switch err := prov.decode(ctx, token, now, &cl, &cl.Claims); {
	case errors.Is(err, ErrUnavailable):
		return Identity{}, ErrUnavailable
	case err != nil:
		return Identity{}, refuse(err)
	}
	made := digest.Sum(digest.SignInNonce, sensitive.RevealSecret(nonce))
	switch {
	case cl.IssuedAt == nil || now.After(cl.IssuedAt.Time().Add(MaxAge)) || !cl.IssuedAt.Time().After(issuedAfter):
		return Identity{}, refuse(ErrIssuedAt)
	case subtle.ConstantTimeCompare([]byte(cl.Nonce), []byte(made)) != 1:
		return Identity{}, refuse(ErrNonce)
	case cl.Subject == "":
		return Identity{}, refuse(ErrSubject)
	}
	until := cl.Expiry.Time().Add(leeway)
	if aged := cl.IssuedAt.Time().Add(MaxAge); aged.Before(until) {
		until = aged
	}
	who := Identity{Subject: cl.Subject, Nonce: cl.Nonce, Until: until}
	if cl.EmailVerified {
		who.Email = cl.Email
	}
	return who, nil
}

// decode decodes token's claims into into, whose registered claims are base, once its signature verifies with the
// provider's key and its registered claims pass at now (registered): the steps a sign-in's and a push's tokens share.
// Its error is the Err value that refuses the token, or ErrUnavailable while the provider's keys are out of reach. It
// is the ID tokens' and the development provider's key's one consumer (scope.Encoders), the one place the package
// reveals them.
func (p provider) decode(ctx context.Context, token sensitive.Secret, now time.Time, into any, base *jwt.Claims) error {
	tok, err := jwt.ParseSigned(sensitive.RevealSecret(token), []jose.SignatureAlgorithm{p.algorithm})
	if err != nil || len(tok.Headers) != 1 {
		return ErrMalformed
	}
	var key any
	if p.key == nil {
		key = []byte(sensitive.RevealSecret(p.secret))
	} else if key, err = p.key(ctx, tok.Headers[0].KeyID); errors.Is(err, ErrUnavailable) {
		return ErrUnavailable
	} else if err != nil {
		return ErrUnknownKey
	}
	if tok.Claims(key, into) != nil {
		return ErrSignature
	}
	return p.checkRegistered(*base, now)
}

// checkRegistered returns the Err value that refuses the registered claims of a token whose signature verified, unless
// its issuer is the provider's and its audience and time claims hold at now, an expiry among them. It is nil when they
// pass.
func (p provider) checkRegistered(cl jwt.Claims, now time.Time) error {
	if !slices.Contains(p.issuers, cl.Issuer) {
		return ErrIssuer
	}
	if err := cl.ValidateWithLeeway(jwt.Expected{AnyAudience: p.audiences, Time: now}, leeway); err != nil {
		return buildRefusal(err)
	}
	if cl.Expiry == nil {
		return ErrExpired
	}
	return nil
}

// buildRefusal returns the Err value for go-jose's refusal of a token's claims. A check expects an audience and a time
// alone, so go-jose refuses for no other reason; one a later go-jose adds is ErrMalformed's, a token this server does
// not read, and none of go-jose's text reaches the client.
func buildRefusal(err error) error {
	switch {
	case errors.Is(err, jwt.ErrInvalidAudience):
		return ErrAudience
	case errors.Is(err, jwt.ErrNotValidYet):
		return ErrNotYetValid
	case errors.Is(err, jwt.ErrExpired):
		return ErrExpired
	case errors.Is(err, jwt.ErrIssuedInTheFuture):
		return ErrIssuedAt
	default:
		return ErrMalformed
	}
}

// refuse refuses a token that failed the check why names, one of the Err values: a *connect.Error made for the call.
func refuse(why error) error { return connect.NewError(connect.CodeUnauthenticated, why) }

// SignDev returns a dev provider token for subject, signed with key, issued at now, carrying the digest of nonce: what
// the dev client, e2e tests and gate G1 sign in with on a dev or staging server.
func SignDev(key []byte, subject, nonce string, now time.Time) (string, error) {
	return SignDevWith(key, subject, "", nonce, now)
}

// SignDevWith is SignDev, vouching too for email as verified unless it is empty, as Google and Apple vouch for an
// account's: what an invite by email is matched to.
func SignDevWith(key []byte, subject, email, nonce string, now time.Time) (string, error) {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.HS256, Key: key}, (&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		return "", err
	}
	return jwt.Signed(signer).Claims(claims{
		Claims: jwt.Claims{
			Issuer: DevIssuer, Audience: jwt.Audience{DevAudience}, Subject: subject,
			IssuedAt: jwt.NewNumericDate(now), Expiry: jwt.NewNumericDate(now.Add(MaxAge)),
		},
		Nonce: digest.Sum(digest.SignInNonce, nonce), Email: email, EmailVerified: email != "",
	}).Serialize()
}

// SignInDev returns a sign-in as subject through the dev provider: a token SignDev signs with key, issued now,
// carrying a random nonce. The caller sets the Device it signs in from; taking it here would make this a hand mapper
// from one generated type to another (tools/lint/mappers).
func SignInDev(key []byte, subject string) (*apiv1.SignInRequest, error) {
	nonce := rand.Text()
	token, err := SignDev(key, subject, nonce, time.Now())
	if err != nil {
		return nil, err
	}
	return &apiv1.SignInRequest{Provider: apiv1.Provider_PROVIDER_DEV, IdToken: token, Nonce: nonce}, nil
}

// ConfirmDev returns a deletion of subject's account through the dev provider, confirmed as SignInDev signs in: a
// fresh token SignDev signs with key, issued now, carrying a random nonce. It lives here, beside SignInDev, rather
// than in the tests that delete: the request carries the token and nonce in fields marked SENSITIVITY_SECRET, which
// only server/identity may fill (lint.yml's secret-fields).
func ConfirmDev(key []byte, subject string) (*apiv1.DeleteAccountRequest, error) {
	nonce := rand.Text()
	token, err := SignDev(key, subject, nonce, time.Now())
	if err != nil {
		return nil, err
	}
	return &apiv1.DeleteAccountRequest{Provider: apiv1.Provider_PROVIDER_DEV, IdToken: token, Nonce: nonce}, nil
}
