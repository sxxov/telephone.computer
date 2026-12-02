package identity

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/store/control"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/sensitive"
)

// errSignedIn refuses a token whose nonce signed in before: a copy of a token that was used.
var errSignedIn = errors.New("the ID token has signed in already: sign in with the provider again for a new one")

// SignIn checks the request's ID token and signs its device in: the person the token names, created at their first
// sign-in, gets a new device and its session, in the transaction that takes the token's nonce. A token that does not
// pass answers oidc's refusal, Unauthenticated, saying which check failed; the provider's keys out of reach answer
// Unavailable.
func (s *Service) SignIn(ctx context.Context, req apiv1server.SignInRequest) (*apiv1.SignInResponse, error) {
	who, err := s.check(ctx, req.Provider, req.IdToken, req.Nonce)
	if err != nil {
		return nil, err
	}
	token, err := generateToken()
	if err != nil {
		return nil, err
	}
	err = s.control.Write(ctx, func(tx *sql.Tx) error {
		now := time.Now()
		q := controldb.New(tx)
		if err := take(ctx, q, who, now); err != nil {
			return err
		}
		subject := digest.Sum(digest.ProviderSubject, who.Subject)
		if err := q.AddUser(ctx, controldb.AddUserParams{
			ID: uuid.NewString(), Provider: req.Provider, Subject: subject, CreatedAt: now.UnixMilli(),
		}); err != nil {
			return err
		}
		user, err := q.FindUserBySubject(ctx, controldb.FindUserBySubjectParams{Provider: req.Provider, Subject: subject})
		if err != nil {
			return err
		}
		if err := s.keepEmail(ctx, q, user, who.Email, now); err != nil {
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

// keepEmail keeps the digest of the email user signed in with now, or none when their provider verified none, and moves
// their state version when it changes: the invites GetState shows them follow it (SP-5).
func (s *Service) keepEmail(ctx context.Context, q *controldb.Queries, user, email string, now time.Time) error {
	kept := ""
	if email != "" {
		kept = HashEmail(email)
	}
	changed, err := q.SetUserEmail(ctx, controldb.SetUserEmailParams{ID: user, EmailDigest: kept})
	if err != nil || changed == 0 {
		return err
	}
	return control.BumpState(ctx, q, user, now)
}

// check checks a provider's ID token and the nonce behind it, as SignIn and DeleteAccount take them. A token that does
// not pass answers oidc's refusal, Unauthenticated, saying which check failed; the provider's keys out of reach
// answer Unavailable.
func (s *Service) check(ctx context.Context, provider apiv1.Provider, token, nonce sensitive.Secret) (
	oidc.Identity, error,
) {
	who, err := s.tokens.Check(ctx, provider, token, nonce, time.Now())
	if errors.Is(err, oidc.ErrUnavailable) {
		return oidc.Identity{}, connect.NewError(connect.CodeUnavailable,
			errors.New("the provider's signing keys are out of reach: sign in again in a minute"))
	}
	return who, err // a *connect.Error of oidc's own, whose text is its check's
}

// take takes the nonce of who's token through q, the call's write, at now, which the write read once the writer was
// the call's: a token past its time by then is refused, and so is one whose nonce was taken before. A sign-in that
// committed while this one waited read its clock earlier, so the nonces it forgot are of tokens already past their time
// then, and so at now.
func take(ctx context.Context, q *controldb.Queries, who oidc.Identity, now time.Time) error {
	if err := who.CheckValidAt(now); err != nil {
		return err
	}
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
	return nil
}

// errNotYou refuses a deletion whose fresh token names another person than the caller, or comes from another provider
// than the one they signed up with.
var errNotYou = errors.New("the ID token does not name this account: sign in again with the provider and account " +
	"you signed up with")

// DeleteAccount deletes the caller's account once a fresh token from their provider names them (C126). One write takes
// the token's nonce, logs the deletion and deletes the users row, whose cascade signs every device out, ending its
// session, with its push registrations, memberships and subscriptions (RFC §7.7); a Space owner is refused first
// (authz.Depart). It answers once the bucket holds a copy with the deletion, waiting outside the write, so a restore
// never brings the account back (RFC §7.2). The write also queues the erasure of what the account left elsewhere, its
// tenant file last, with its chats read before the cascade takes them (Erasure); every boot erases a logged deletion's
// tenant file and re-queues each erasure not finished.
func (s *Service) DeleteAccount(ctx context.Context, req apiv1server.DeleteAccountRequest) (
	*apiv1.DeleteAccountResponse, error,
) {
	caller := session.ReadCaller(ctx)
	who, err := s.check(ctx, req.Provider, req.IdToken, req.Nonce)
	if err != nil {
		return nil, err
	}
	if err := s.control.Write(ctx, func(tx *sql.Tx) error {
		now := time.Now()
		q := controldb.New(tx)
		if err := take(ctx, q, who, now); err != nil {
			return err
		}
		// A device signed out while the call ran, by a deletion of its account among others, answers as the gate does.
		signedIn, err := q.CheckDeviceSignedIn(ctx, caller.Device)
		switch {
		case err != nil:
			return err
		case !signedIn:
			return session.RefuseSignedOut()
		}
		user, err := q.FindUserBySubject(ctx, controldb.FindUserBySubjectParams{
			Provider: req.Provider, Subject: digest.Sum(digest.ProviderSubject, who.Subject),
		})
		switch {
		case errors.Is(err, sql.ErrNoRows) || err == nil && user != caller.User:
			return connect.NewError(connect.CodePermissionDenied, errNotYou)
		case err != nil:
			return err
		}
		return authz.DepartSpaces(ctx, tx, user, func() error {
			if err := q.LogDeletion(ctx, controldb.LogDeletionParams{UserID: user, DeletedAt: now.UnixMilli()}); err != nil {
				return err
			}
			if err := queueErasure(ctx, q, user, now); err != nil {
				return err
			}
			return q.DeleteUser(ctx, user)
		})
	}); err != nil {
		return nil, err
	}
	if err := s.landed(ctx); err != nil {
		return nil, err
	}
	return &apiv1.DeleteAccountResponse{}, nil
}

// SignOut signs the calling device out, as Revoke does another.
func (s *Service) SignOut(ctx context.Context, _ apiv1server.SignOutRequest) (*apiv1.SignOutResponse, error) {
	caller := session.ReadCaller(ctx)
	if err := s.revokeDevice(ctx, caller.User, caller.Device); err != nil {
		return nil, err
	}
	return &apiv1.SignOutResponse{}, nil
}
