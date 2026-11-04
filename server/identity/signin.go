package identity

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/identity/session"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// errSignedIn refuses a token whose nonce signed in before: a copy of a token that was used.
var errSignedIn = errors.New("the ID token has signed in already: sign in with the provider again for a new one")

// SignIn checks the request's ID token and signs its device in: the person the token names, created at their first
// sign-in, gets a new device and its session, in the transaction that takes the token's nonce. A token that does not
// pass answers Unauthenticated, saying which check failed; the provider's keys out of reach answer Unavailable.
func (s *Service) SignIn(ctx context.Context, req apiv1server.SignInRequest) (*apiv1.SignInResponse, error) {
	who, err := s.tokens.Check(ctx, req.Provider, sensitive.RevealSecret(req.IdToken), sensitive.RevealSecret(req.Nonce),
		time.Now())
	if errors.Is(err, idtoken.ErrUnavailable) {
		return nil, connect.NewError(connect.CodeUnavailable,
			errors.New("the provider's signing keys are out of reach: sign in again in a minute"))
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeUnauthenticated, err)
	}
	token, err := newToken()
	if err != nil {
		return nil, err
	}
	err = s.control.Write(ctx, func(tx *sql.Tx) error {
		// The clock is read again once the writer is this call's, and a token past its time by then is refused. A
		// sign-in that committed while this one waited read its clock earlier, so the nonces it forgot are of tokens
		// already past their time then, and so at this reading.
		now := time.Now()
		if now.After(who.Until) {
			return connect.NewError(connect.CodeUnauthenticated, idtoken.ErrExpired)
		}
		q := controldb.New(tx)
		if err := q.ForgetSignInNonces(ctx, now.UnixMilli()); err != nil {
			return err
		}
		taken, err := q.TakeSignInNonce(ctx, controldb.TakeSignInNonceParams{
			Nonce: who.Nonce, ExpiresAt: who.Until.UnixMilli(),
		})
		if err != nil {
			return err
		}
		if taken == 0 {
			return connect.NewError(connect.CodeUnauthenticated, errSignedIn)
		}
		subject := digest.Sum(digest.ProviderSubject, who.Subject)
		if err := q.AddUser(ctx, controldb.AddUserParams{
			ID: uuid.NewString(), Provider: req.Provider, Subject: subject, CreatedAt: now.UnixMilli(),
		}); err != nil {
			return err
		}
		user, err := q.UserBySubject(ctx, controldb.UserBySubjectParams{Provider: req.Provider, Subject: subject})
		if err != nil {
			return err
		}
		return q.AddDevice(ctx, controldb.AddDeviceParams{
			ID: uuid.NewString(), UserID: user, Session: digest.Sum(digest.Session, token),
			Platform: req.Device.Platform, Model: req.Device.Model, SignedInAt: now.UnixMilli(),
		})
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.SignInResponse{SessionToken: token}, nil
}

// SignOut signs the calling device out, as Revoke does another.
func (s *Service) SignOut(ctx context.Context, _ apiv1server.SignOutRequest) (*apiv1.SignOutResponse, error) {
	caller := session.CallerOf(ctx)
	if err := s.revoke(ctx, caller.User, caller.Device); err != nil {
		return nil, err
	}
	return &apiv1.SignOutResponse{}, nil
}
