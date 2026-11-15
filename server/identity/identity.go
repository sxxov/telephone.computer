// Package identity signs people in and keeps their devices (RFC §7.7). SignIn checks a provider's ID token
// (idtoken) and starts a session bound to a new device: an opaque 256-bit token that only the device holds, which
// control.db keeps as its digest in the device's row. The session lasts as long as the row: signing out or revoking
// the device deletes it, with its push registration, and answers once the bucket holds that (RFC §7.2), so a restore
// never brings the session back. session's Gate checks the session of every other call from its
// headers, before Connect reads the body, and runs the call as its Caller. A refusal's text quotes no token, nonce or
// session.
package identity

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"log/slog"
	"strings"

	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/push"
	"telephone.computer/shared/digest"
	"telephone.computer/shared/sqltx"
)

// tokenBytes is the size of a session token and of a push endpoint's secret: 256 random bits.
const tokenBytes = 32

// EmailDigest is how control.db keeps an email address: the digest of it in lower case, which an invite to it and
// its owner's sign-in share. Providers and inviters write the part before the @ in any case, and no provider this
// server offers tells two addresses apart by it.
func EmailDigest(address string) string { return digest.Sum(digest.Email, strings.ToLower(address)) }

// PushRoute is where the server takes web pushes (RFC §7.7): a push endpoint is the server's public URL, PushRoute and
// the endpoint's secret, and the push relay mounts it (push.Route).
const PushRoute = push.Path

// Service serves AuthService and DeviceService over control.db.
type Service struct {
	control *sqltx.File
	tokens  *idtoken.Checker
	// landed returns once the bucket holds a copy of control.db with every write committed before it
	// (replica.Landed), or refuses.
	landed func(context.Context) error
	// pushURL is the start of every web push endpoint: the server's public URL and PushRoute.
	pushURL string
	// challenges are the challenge doorbells sent to push tokens not yet proven.
	challenges *challenges
	logger     *slog.Logger
}

// New returns the Service over control, which checks ID tokens with tokens, waits on landed before a sign-out answers,
// gives web push endpoints under publicURL, the server's URL as devices reach it, with no path, as config.Load keeps
// it, and sends push tokens their challenges through gateways.
func New(control *sqltx.File, tokens *idtoken.Checker, landed func(context.Context) error, publicURL string,
	gateways push.Gateways, logger *slog.Logger,
) *Service {
	return &Service{
		control: control, tokens: tokens, landed: landed, pushURL: publicURL + PushRoute,
		challenges: newChallenges(gateways), logger: logger,
	}
}

// newToken returns tokenBytes random bytes as the device holds them.
func newToken() (string, error) {
	b := make([]byte, tokenBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
