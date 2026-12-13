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

// SessionMark is the device's session as MarkSession found it, so a record of what our server answered in that
// session is dropped once the session has ended.
type SessionMark struct {
	ended uint64
}

// MarkSession returns the device's session as it stands. A caller takes it before the call to our server whose answer
// it records.
func (s *Sync) MarkSession() SessionMark {
	return SessionMark{ended: s.session.Load()}
}

// CloseSession ends the device's session: it forgets every window, every chat's plan and the server's state
// (forgetSession), then deletes the session token, and then its provider, from the host's keychain, so a later sign-in
// uploads none of this user's queue. Account deletion ends the session alike, once the server has answered it. A
// forget that committed but left the WAL untruncated still deletes the token, and returns ErrNotScrubbed after; any
// other error leaves the token as it was, and signing out again finishes it.
func (s *Sync) CloseSession(ctx context.Context) error {
	return s.endSession(ctx, nil, func() error { return deleteSessionToken(ctx, s.host) })
}

// deleteSessionToken deletes the session token from host's keychain, then its provider, so no token stands without
// one.
func deleteSessionToken(ctx context.Context, host corev1.PlatformHostService) error {
	if _, err := host.DeleteSecret(ctx,
		&corev1.DeleteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN}); err != nil {
		return err
	}
	_, err := host.DeleteSecret(ctx, &corev1.DeleteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_PROVIDER})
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
		func() error { return deleteSessionToken(ctx, s.host) })
	if err == nil {
		s.refused.CompareAndSwap(refused, 0)
	}
	return err
}

// StartSession starts a session with token, the one our server's SignIn issued for an ID token of provider: it forgets
// everything of the last session's as CloseSession does, then writes provider and then token to the host's keychain, so
// the new session uploads none of the last one's queue, even before it reads the new user's state, and no token stands
// without its provider. Its errors are CloseSession's.
func (s *Sync) StartSession(ctx context.Context, token string, provider corev1.SignInProvider) error {
	return s.endSession(ctx, nil, func() error {
		if _, err := s.host.WriteSecret(ctx, &corev1.WriteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_PROVIDER,
			Value: provider.String()}); err != nil {
			return err
		}
		_, err := s.host.WriteSecret(ctx,
			&corev1.WriteSecretRequest{Secret: corev1.Secret_SECRET_SESSION_TOKEN, Value: token})
		return err
	})
}

// ReadSessionState reads the device's session from the host's keychain: SignedOut while it holds no session token,
// else SignedIn naming the provider kept beside the token, SIGN_IN_PROVIDER_UNSPECIFIED if it names none the core
// knows. A keychain the host cannot read fails it with the host's error.
func (s *Sync) ReadSessionState(ctx context.Context) (*corev1.SessionState, error) {
	token, err := readSessionSecret(ctx, s.host, corev1.Secret_SECRET_SESSION_TOKEN)
	if err != nil {
		return nil, err
	}
	if token == "" {
		return &corev1.SessionState{State: &corev1.SessionState_SignedOut_{SignedOut: &corev1.SessionState_SignedOut{}}},
			nil
	}
	provider, err := readSessionSecret(ctx, s.host, corev1.Secret_SECRET_SESSION_PROVIDER)
	if err != nil {
		return nil, err
	}
	return &corev1.SessionState{State: &corev1.SessionState_SignedIn_{SignedIn: &corev1.SessionState_SignedIn{
		Provider: corev1.SignInProvider(corev1.SignInProvider_value[provider]),
	}}}, nil
}

// readSessionSecret returns the value host's keychain holds of secret, "" for none or an empty one. A keychain the
// host cannot read fails it with the host's error, and an answer with neither the value nor its absence with
// errNoOutcome.
func readSessionSecret(ctx context.Context, host corev1.PlatformHostService, secret corev1.Secret) (string, error) {
	read, err := host.ReadSecret(ctx, &corev1.ReadSecretRequest{Secret: secret})
	if err != nil {
		return "", err
	}
	switch outcome := read.GetOutcome().(type) {
	case *corev1.ReadSecretResponse_Found_:
		return outcome.Found.GetValue(), nil
	case *corev1.ReadSecretResponse_Missing_:
		return "", nil
	}
	return "", errNoOutcome
}

// WatchSession returns a channel closed at the session's next change (endSession), whether or not the keychain took
// it: a reader takes the channel, then reads the session (ReadSessionState), so it misses no change.
func (s *Sync) WatchSession() <-chan struct{} {
	return *s.sessionChanged.Load()
}

// notifySessionChange closes the channel WatchSession hands out, in place of a new one.
func (s *Sync) notifySessionChange() {
	next := make(chan struct{})
	close(*s.sessionChanged.Swap(&next))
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
	s.notifySessionChange()
	if kerr != nil {
		return errors.Join(err, kerr)
	}
	s.KickRun()
	return err
}

// forgetSession forgets every window, unsent, every chat's plan, the server's state and for which push token each
// account's endpoint was given, in one change: they are the user's whose session ended, and none goes to the next
// user's account. Our server deleted the device's endpoints with its session, so the next session's registration
// gives each account a new one under the reference it keeps. It erases (store's Erase), so neither core.sqlite nor its
// WAL keeps the state, whose Spaces' names are the user's own words, once it returns. A chat the next user's state
// lists plans afresh.
func (s *Sync) forgetSession(ctx context.Context) error {
	return s.store.Erase(ctx, func(q *coredb.Queries) error {
		if err := forgetSessionWindows(ctx, q); err != nil {
			return err
		}
		if err := q.ForgetPushTokenDigests(ctx); err != nil {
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
