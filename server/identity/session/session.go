// Package session admits each call by the session its headers carry (RFC §7.7, §8.3): where the Authorization header
// enters, ahead of the body. A session is an opaque token that SignIn (server/identity) gives one device, which
// control.db keeps as its digest in the device's row, so it lasts as long as the row. Gate runs before Connect reads a
// call's body: a call to a method that needs a session runs as the Caller its token's row names, and any other is
// refused with RefuseSignedOut, whose text quotes nothing the call carried.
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
	"telephone.computer/shared/database"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/procedure"
)

// ErrSignIn is why a call without a live session is refused: Gate's answer, and a handler's whose device was signed out
// while the call ran.
var ErrSignIn = errors.New("the call carries no live session: sign in, then call with the session token SignIn " +
	"returns")

// RefuseSignedOut lets the client distinguish a lost session from a provider token refusal. Each call gets its own
// error so its response headers cannot reach another call.
func RefuseSignedOut() error {
	detail, err := connect.NewErrorDetail(&apiv1.SignedOut{})
	if err != nil {
		panic(fmt.Errorf("session: encode SignedOut detail: %w", err))
	}
	refused := connect.NewError(connect.CodeUnauthenticated, ErrSignIn)
	refused.AddDetail(detail)
	return refused
}

// Caller is who a call runs as: the user and the device whose session it carries.
type Caller struct {
	User, Device string
}

type callerKey struct{}

// ReadCaller returns who the call ctx serves runs as. Every call but SignIn runs as someone, since Gate admits no other
// call without a session, so a ctx without a caller is a programming error, and ReadCaller panics.
func ReadCaller(ctx context.Context) Caller {
	c, ok := ctx.Value(callerKey{}).(Caller)
	if !ok {
		panic("session: a call runs without a caller")
	}
	return c
}

// Gate returns the gate api.NewMux admits each call through, over control.db: a call to a method that needs no
// session (procedure.IsSessionFree, SignIn alone) with none, and every other call with a live one as Authorization:
// Bearer <session token>, which it runs as the session's Caller. It reads the header, deletes it and digests the token
// first, on every call, SignIn's too, so no interceptor or handler after it sees the token. It reads one row, from the
// read pool: the digest lookup alone decides, so a token of the wrong length is refused as one never issued, with
// RefuseSignedOut.
func Gate(control *database.File) connect.RequestGateFunc {
	return func(ctx context.Context, spec connect.Spec, _ connect.Peer, header http.Header) (context.Context, error) {
		token, bearer := strings.CutPrefix(header.Get("Authorization"), "Bearer ")
		header.Del("Authorization")
		sum := digest.Sum(digest.Session, token)
		if procedure.IsSessionFree(spec.Procedure) {
			return ctx, nil
		}
		if !bearer {
			return nil, RefuseSignedOut()
		}
		var device controldb.FindSessionDeviceRow
		err := control.Read(ctx, func(tx *sql.Tx) (err error) {
			device, err = controldb.New(tx).FindSessionDevice(ctx, sum)
			return err
		})
		if errors.Is(err, sql.ErrNoRows) {
			return nil, RefuseSignedOut()
		}
		if err != nil {
			return nil, fmt.Errorf("session: check a session: %w", err)
		}
		return context.WithValue(ctx, callerKey{}, Caller{User: device.UserID, Device: device.ID}), nil
	}
}
