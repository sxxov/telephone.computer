package identity

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/refusal"
)

// errNotYou refuses a deletion whose fresh token names another person than the caller, or comes from another provider
// than the one they signed up with.
var errNotYou = errors.New("the ID token does not name this account: sign in again with the provider and account " +
	"you signed up with")

// DeleteAccount deletes the caller's account once a fresh token from their provider names them (C126). One write takes
// the token's nonce, logs the deletion and deletes the users row, whose cascade signs every device out, ending its
// session, with its push registrations, memberships and subscriptions (RFC §7.7); a Space owner is refused first
// (authz.DepartSpaces). It answers once the bucket holds a copy with the deletion, waiting outside the write, so a
// restore never brings the account back (RFC §7.2). The write also queues the erasure of what the account left
// elsewhere, its tenant file last, with its chats read before the cascade takes them (Erasure); every boot erases a
// logged deletion's tenant file and re-queues each erasure not finished.
func (s *Service) DeleteAccount(ctx context.Context, req apiv1server.DeleteAccountRequest) (
	*apiv1.DeleteAccountResponse, error,
) {
	caller := session.ReadCaller(ctx)
	who, err := s.checkSignInToken(ctx, req.Provider, req.IdToken, req.Nonce)
	if err != nil {
		return nil, err
	}
	if err := s.control.Write(ctx, func(tx *sql.Tx) error {
		now := time.Now()
		q := controldb.New(tx)
		if err := takeSignInNonce(ctx, q, who, now); err != nil {
			return err
		}
		// A device signed out while the call ran, by a deletion of its account among others, answers as the gate does.
		signedIn, err := q.CheckDeviceSignedIn(ctx, caller.Device)
		switch {
		case err != nil:
			return err
		case !signedIn:
			return refusal.BuildSignedOut()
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
