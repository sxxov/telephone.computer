// Package identity signs people in and keeps their devices (RFC §7.7). SignIn checks a provider's ID token
// (idtoken) and starts a session bound to a new device: an opaque 256-bit token that only the device holds, which
// control.db keeps as its digest in the device's row. The session lasts as long as the row: signing out or revoking
// the device deletes it, with its push registration. Gate checks the session of every other call from its headers,
// before Connect reads the body, and runs the call as its Caller. A refusal's text quotes no token, nonce or session.
package identity

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"connectrpc.com/connect"

	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/digest"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
)

// tokenBytes is the size of a session token and of a push endpoint's secret: 256 random bits.
const tokenBytes = 32

// tokenLen is the length of either as the device holds it, base64url without padding.
var tokenLen = base64.RawURLEncoding.EncodedLen(tokenBytes)

// public are the procedures a call without a session may make.
var public = map[string]bool{apiv1connect.AuthServiceSignInProcedure: true}

// errSignIn refuses a call without a live session.
var errSignIn = connect.NewError(connect.CodeUnauthenticated,
	errors.New("the call carries no live session: sign in, then call with the session token SignIn returns"))

// Caller is who a call runs as: the user and the device whose session it carries.
type Caller struct {
	User, Device string
}

type callerKey struct{}

// CallerOf returns who the call ctx serves runs as. Every call but SignIn runs as someone, since Gate admits no other
// call without a session, so a ctx without a caller is a programming error, and CallerOf panics.
func CallerOf(ctx context.Context) Caller {
	c, ok := ctx.Value(callerKey{}).(Caller)
	if !ok {
		panic("identity: a call runs without a caller")
	}
	return c
}

// Service serves AuthService and DeviceService over control.db.
type Service struct {
	control *store.File
	tokens  *idtoken.Checker
	// pushURL is the start of every web push endpoint: the server's public URL and the push route.
	pushURL string
	logger  *slog.Logger
}

// New returns the Service over control, which checks ID tokens with tokens and gives web push endpoints under
// publicURL, the server's URL as devices reach it.
func New(control *store.File, tokens *idtoken.Checker, publicURL string, logger *slog.Logger) *Service {
	return &Service{control: control, tokens: tokens, pushURL: strings.TrimSuffix(publicURL, "/") + "/push/",
		logger: logger}
}

// Gate admits a call from its headers: SignIn with none, every other call with a live session as
// Authorization: Bearer <session token>, which it runs as the session's Caller. It reads one row, from the read pool.
func (s *Service) Gate(ctx context.Context, spec connect.Spec, _ connect.Peer, header http.Header) (
	context.Context, error,
) {
	if public[spec.Procedure] {
		return ctx, nil
	}
	token, ok := strings.CutPrefix(header.Get("Authorization"), "Bearer ")
	if !ok || len(token) != tokenLen {
		return nil, errSignIn
	}
	device, err := controldb.New(s.control.Read).SessionDevice(ctx, digest.Sum(digest.Session, token))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, errSignIn
	}
	if err != nil {
		return nil, fmt.Errorf("identity: check a session: %w", err)
	}
	return context.WithValue(ctx, callerKey{}, Caller{User: device.UserID, Device: device.ID}), nil
}

// write runs fn in one transaction on control.db's writer, and commits it unless fn fails.
func (s *Service) write(ctx context.Context, fn func(*controldb.Queries) error) (err error) {
	tx, err := s.control.Write.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if rollback := tx.Rollback(); err != nil && !errors.Is(rollback, sql.ErrTxDone) {
			err = errors.Join(err, rollback)
		}
	}()
	if err := fn(controldb.New(tx)); err != nil {
		return err
	}
	return tx.Commit()
}

// newToken returns tokenBytes random bytes as the device holds them.
func newToken() (string, error) {
	b := make([]byte, tokenBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
