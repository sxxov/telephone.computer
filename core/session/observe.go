package session

import (
	"context"
	"errors"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
)

// sessionKey keys the device's one session row, signed in or out.
const sessionKey = "session"

// ObserveSession sends the device's session as one row, which decides the app's root, until ctx ends: in a core that
// names no server, NO_SERVER, for good; else the session the keychain holds (ReadSessionState) at once, then again at
// each change of the session (WatchSession: a sign-in or sign-out here, our server's refusal of the session, or
// Start's end of a session an earlier install left), sent as an update when it differs (store.Diff). A keychain the
// host cannot read ends the stream with the host's error.
func (s *Service) ObserveSession(ctx context.Context, _ *corev1.ObserveSessionRequest,
	send func(*corev1.ObserveSessionResponse) error,
) error {
	windows, err := s.loadSync()
	if errors.Is(err, coresync.ErrNoServer) {
		noServer := &corev1.SessionState{State: &corev1.SessionState_NoServer_{NoServer: &corev1.SessionState_NoServer{}}}
		rows := []*corev1.SessionRow{{Key: sessionKey, State: noServer}}
		if err := send(corev1.NewObserveSessionResponse(true, rows, nil)); err != nil {
			return err
		}
		<-ctx.Done()
		return ctx.Err()
	}
	if err != nil {
		return err
	}
	var shown []*corev1.SessionRow
	for first := true; ; first = false {
		changed := windows.WatchSession()
		state, err := windows.ReadSessionState(ctx)
		if err != nil {
			return err
		}
		rows := []*corev1.SessionRow{{Key: sessionKey, State: state}}
		if first {
			if err := send(corev1.NewObserveSessionResponse(true, rows, nil)); err != nil {
				return err
			}
			shown = rows
		} else if update, ok := store.Diff(shown, rows, corev1.NewObserveSessionResponse); ok {
			if err := send(update); err != nil {
				return err
			}
			shown = rows
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-changed:
		}
	}
}
