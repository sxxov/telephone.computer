// Package identity signs people in and keeps their devices (RFC §7.7). SignIn checks a provider's ID token
// (idtoken) and starts a session bound to a new device: an opaque 256-bit token that only the device holds, which
// control.db keeps as its digest in the device's row. The session lasts as long as the row: signing out or revoking
// the device deletes it, with its push registration. session's Gate checks the session of every other call from its
// headers, before Connect reads the body, and runs the call as its Caller. A refusal's text quotes no token, nonce or
// session.
package identity

import (
	"crypto/rand"
	"encoding/base64"
	"log/slog"

	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/store"
)

// tokenBytes is the size of a session token and of a push endpoint's secret: 256 random bits.
const tokenBytes = 32

// PushRoute is where the server takes web pushes (RFC §7.7): a push endpoint is the server's public URL, PushRoute and
// the endpoint's secret, and the push relay mounts it.
const PushRoute = "/push/"

// Service serves AuthService and DeviceService over control.db.
type Service struct {
	control *store.File
	tokens  *idtoken.Checker
	// pushURL is the start of every web push endpoint: the server's public URL and PushRoute.
	pushURL string
	logger  *slog.Logger
}

// New returns the Service over control, which checks ID tokens with tokens and gives web push endpoints under
// publicURL, the server's URL as devices reach it, with no path, as config.Load keeps it.
func New(control *store.File, tokens *idtoken.Checker, publicURL string, logger *slog.Logger) *Service {
	return &Service{control: control, tokens: tokens, pushURL: publicURL + PushRoute, logger: logger}
}

// newToken returns tokenBytes random bytes as the device holds them.
func newToken() (string, error) {
	b := make([]byte, tokenBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
