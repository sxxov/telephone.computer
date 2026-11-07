// Package session admits each call by the session its headers carry (RFC §7.7, §8.3): where the Authorization header
// enters, ahead of the body. A session is an opaque token that SignIn (server/identity) gives one device, which
// control.db keeps as its digest in the device's row, so it lasts as long as the row. Gate runs before Connect reads a
// call's body: a call to a method that needs a session runs as the Caller its token's row names, and any other is
// refused with NotSignedIn, whose text quotes nothing the call carried.
package session

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"connectrpc.com/connect"

	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/digest"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/sqltx"
)

// public are the procedures a call without a session may make.
var public = map[string]bool{apiv1connect.AuthServiceSignInProcedure: true}

// ErrSignIn is why a call without a live session is refused: Gate's answer, and a handler's whose device was signed
// out while the call ran. Each refusal is its own *connect.Error (NotSignedIn), so headers one call sets on it reach no
// other.
var ErrSignIn = errors.New("the call carries no live session: sign in, then call with the session token SignIn " +
	"returns")

// NotSignedIn is the refusal of a call without a live session: Unauthenticated, wrapping ErrSignIn.
func NotSignedIn() error { return connect.NewError(connect.CodeUnauthenticated, ErrSignIn) }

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
		panic("session: a call runs without a caller")
	}
	return c
}

// Gate returns the gate api.NewMux admits each call through, over control.db: SignIn with no session, and every other
// call with a live one as Authorization: Bearer <session token>, which it runs as the session's Caller. It reads the
// header, deletes it and digests the token first, on every call, SignIn's too, so no interceptor or handler after it
// sees the token. It reads one row, from the read pool: the digest lookup alone decides, so a token of the wrong
// length is refused as one never issued, with NotSignedIn.
func Gate(control *sqltx.File) connect.RequestGateFunc {
	return func(ctx context.Context, spec connect.Spec, _ connect.Peer, header http.Header) (context.Context, error) {
		token, bearer := strings.CutPrefix(header.Get("Authorization"), "Bearer ")
		header.Del("Authorization")
		sum := digest.Sum(digest.Session, token)
		if public[spec.Procedure] {
			return ctx, nil
		}
		if !bearer {
			return nil, NotSignedIn()
		}
		var device controldb.SessionDeviceRow
		err := control.Read(ctx, func(tx *sql.Tx) (err error) {
			device, err = controldb.New(tx).SessionDevice(ctx, sum)
			return err
		})
		if errors.Is(err, sql.ErrNoRows) {
			return nil, NotSignedIn()
		}
		if err != nil {
			return nil, fmt.Errorf("session: check a session: %w", err)
		}
		return context.WithValue(ctx, callerKey{}, Caller{User: device.UserID, Device: device.ID}), nil
	}
}
