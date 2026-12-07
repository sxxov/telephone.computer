package sync

import (
	"context"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
)

// errSessionEnded ends a read of the state, or a pass, begun in a session that has since ended (StartSession,
// CloseSession): what it read or was handed is the last user's, so it keeps and uploads nothing, and Run reads the
// state again.
var errSessionEnded = errors.New("the device's session ended while the state was read or used")

// CloseSession ends the device's session: it forgets every window, every chat's plan and the server's state
// (forgetSession), then deletes the session token from the host's keychain, so a later sign-in uploads none of this
// user's queue. Account deletion ends the session alike, once the server has answered it. A forget that committed but
// left the WAL untruncated still deletes the token, and returns ErrNotScrubbed after; any other error leaves the token
// as it was, and signing out again finishes it.
func (s *Sync) CloseSession(ctx context.Context) error {
	return s.endSession(ctx, nil, func() error { return s.deleteToken(ctx) })
}

func (s *Sync) deleteToken(ctx context.Context) error {
	_, err := s.host.DeleteSecret(ctx, &corev1.DeleteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN})
	return err
}

// refuseSession hands Run the end of the session a call carried that our server refused as signed out, the token's
// changes counted before the call read it: Run ends it outside any pass's turn (endRefusedSession), since the refused
// call may be a pass's own. Of several refusals the newest session's stands.
func (s *Sync) refuseSession(changes uint64) {
	for {
		held := s.refused.Load()
		if held > changes || s.refused.CompareAndSwap(held, changes+1) {
			break
		}
	}
	s.KickRun()
}

// endRefusedSession ends, as CloseSession does, the session our server refused as signed out (refuseSession), unless
// the token has changed since the refused call read it: the call then carried the last session's token, or the new
// one, which a later call's refusal ends. Once the session has ended, or was found already moved on, the refusal is
// done with.
func (s *Sync) endRefusedSession(ctx context.Context) error {
	refused := s.refused.Load()
	err := s.endSession(ctx, func() bool { return s.tokenChanges.Load()+1 == refused },
		func() error { return s.deleteToken(ctx) })
	if err == nil {
		s.refused.CompareAndSwap(refused, 0)
	}
	return err
}

// StartSession starts a session with token, the one our server's SignIn issued: it forgets everything of the last
// session's as CloseSession does, then writes token to the host's keychain, so the new session uploads none of the last
// one's queue, even before it reads the new user's state. Its errors are CloseSession's.
func (s *Sync) StartSession(ctx context.Context, token string) error {
	return s.endSession(ctx, nil, func() error {
		_, err := s.host.WriteSecret(ctx,
			&corev1.WriteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN, Value: token})
		return err
	})
}

// endSession ends the session in the pass's turn, so no pass plans or uploads in between: it moves the session on, so a
// state read, or handed to a pass, before then keeps and uploads nothing (errSessionEnded); forgets the user's rows;
// then changes the token with changeToken, and counts the change. Run reads the new session's state at once (KickRun).
// current, when set, is asked in the turn, so no other end comes between its answer and this one: false ends nothing.
func (s *Sync) endSession(ctx context.Context, current func() bool, changeToken func() error) error {
	select {
	case s.turn <- struct{}{}:
	case <-ctx.Done():
		return context.Cause(ctx)
	}
	defer func() { <-s.turn }()
	if current != nil && !current() {
		return nil
	}
	s.session.Add(1)
	// ErrNotScrubbed: the forget committed and only the WAL's truncation failed, so the token changes all the same, or
	// the next read of the state would plan for the user who left; the next Erase truncates the WAL.
	err := s.forgetSession(ctx)
	if err != nil && !errors.Is(err, store.ErrNotScrubbed) {
		return err
	}
	kerr := changeToken()
	// Counted whether or not the keychain took it: a refusal counted before may then have carried either token.
	s.tokenChanges.Add(1)
	if kerr != nil {
		return errors.Join(err, kerr)
	}
	s.KickRun()
	return err
}

// forgetSession forgets every window, unsent, every chat's plan and the server's state, in one change: they are the
// user's whose session ended, and none goes to the next user's account. It erases (store's Erase), so neither
// core.sqlite nor its WAL keeps the state, whose Spaces' names are the user's own words, once it returns. A chat the
// next user's state lists plans afresh.
func (s *Sync) forgetSession(ctx context.Context) error {
	return s.store.Erase(ctx, func(q *coredb.Queries) error {
		if err := forgetSessionWindows(ctx, q); err != nil {
			return err
		}
		return q.ForgetServerState(ctx)
	})
}

// forgetSessionWindows forgets every window, unsent, and every chat's plan, held or not, as a user's who is gone:
// signed out, or signed in again as another user (RefreshState).
func forgetSessionWindows(ctx context.Context, q *coredb.Queries) error {
	if err := q.ForgetEveryUpload(ctx); err != nil {
		return err
	}
	return q.ForgetEveryPlan(ctx)
}
