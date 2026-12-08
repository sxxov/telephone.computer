// Package dev is the dev identity provider: it signs the ID tokens a dev server takes in place of Apple's or Google's,
// with the HS256 key that server is configured with (server/config's DEV_SIGN_IN_KEY), and checks one as a server
// would. The server, tools/cmd/seed and a core a local dev build started with that key sign with it, so the token
// each makes is the one the server checks; a token it signs is good on any server holding the same key, which is why
// only the local dev server's key reaches a build.
package dev

import (
	"errors"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"

	"telephone.computer/shared/digest"
)

// The dev provider's tokens name this issuer and this audience.
const (
	Issuer   = "telephone.computer/dev"
	Audience = "telephone.computer"
)

// Subject is the dev user's account at the dev provider: tools/cmd/seed gives it a Space, and a local dev build signs
// in as it, so the build finds that Space.
const Subject = "dev"

// lifetime is how long after it is issued a token expires: the longest a server takes any provider's token for
// (server/identity/oidc's MaxAge).
const lifetime = 5 * time.Minute

// leeway is the clock skew Check allows between the signer and the checker, either way, as a server allows.
const leeway = 30 * time.Second

// ErrRefused is a token Check does not pass. It names no claim, as it quotes nothing of the token.
var ErrRefused = errors.New("the dev token does not verify, or is not for this nonce now")

// claims are a dev token's claims, which a server reads as it reads Apple's and Google's.
type claims struct {
	jwt.Claims
	Nonce         string `json:"nonce"`
	Email         string `json:"email,omitempty"`
	EmailVerified bool   `json:"email_verified,omitempty"`
}

// Sign returns a dev token for subject, signed with key, issued at now and expiring lifetime later, carrying the digest
// of nonce (digest.SignInNonce), and vouching for email as verified unless it is empty, as Google and Apple vouch for
// an account's.
func Sign(key []byte, subject, email, nonce string, now time.Time) (string, error) {
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.HS256, Key: key}, (&jose.SignerOptions{}).WithType("JWT"))
	if err != nil {
		return "", err
	}
	return jwt.Signed(signer).Claims(claims{
		Claims: jwt.Claims{
			Issuer: Issuer, Audience: jwt.Audience{Audience}, Subject: subject,
			IssuedAt: jwt.NewNumericDate(now), Expiry: jwt.NewNumericDate(now.Add(lifetime)),
		},
		Nonce: digest.Sum(digest.SignInNonce, nonce), Email: email, EmailVerified: email != "",
	}).Serialize()
}

// Check returns the subject token names when it is a dev token signed with key, for Issuer and Audience, valid at now,
// carrying the digest of nonce; otherwise ErrRefused. It is what a stand-in for a dev server checks a sign-in with.
func Check(key []byte, token, nonce string, now time.Time) (string, error) {
	tok, err := jwt.ParseSigned(token, []jose.SignatureAlgorithm{jose.HS256})
	if err != nil {
		return "", ErrRefused
	}
	var got claims
	if tok.Claims(key, &got) != nil || got.Issuer != Issuer || got.Expiry == nil ||
		got.ValidateWithLeeway(jwt.Expected{AnyAudience: []string{Audience}, Time: now}, leeway) != nil ||
		got.Nonce != digest.Sum(digest.SignInNonce, nonce) {
		return "", ErrRefused
	}
	return got.Subject, nil
}
