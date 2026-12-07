package session

import (
	"context"
	"errors"

	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coresync "telephone.computer/core/sync"
)

// sessionKey keys the device's one session row, signed in or out.
const sessionKey = "session"

// ObserveSession sends the device's session as one row, which decides the app's root, until ctx ends: in a core that
// names no server, NO_SERVER, for good; else the session the keychain holds (ReadSessionState) at once, then again at
// each change of the session (WatchSession: a sign-in or sign-out here, our server's refusal of the session, or
// Start's end of a session an earlier install left), sent as an update when it differs. A keychain the host cannot
// read ends the stream with the host's error.
func (s *Service) ObserveSession(ctx context.Context, _ *corev1.ObserveSessionRequest,
	send func(*corev1.ObserveSessionResponse) error,
) error {
	sendState := func(state *corev1.SessionState, snapshot bool) error {
		res := &corev1.ObserveSessionResponse{Snapshot: snapshot,
			Rows: []*corev1.SessionRow{{Key: sessionKey, State: state}}}
		if !snapshot {
			res.Changes = []*corev1.RowChange{{Change: &corev1.RowChange_Update_{Update: &corev1.RowChange_Update{}}}}
		}
		return send(res)
	}
	windows, err := s.loadSync()
	if errors.Is(err, coresync.ErrNoServer) {
		noServer := &corev1.SessionState{State: &corev1.SessionState_NoServer_{NoServer: &corev1.SessionState_NoServer{}}}
		if err := sendState(noServer, true); err != nil {
			return err
		}
		<-ctx.Done()
		return ctx.Err()
	}
	if err != nil {
		return err
	}
	var sent *corev1.SessionState
	for {
		changed := windows.WatchSession()
		state, err := windows.ReadSessionState(ctx)
		if err != nil {
			return err
		}
		if !proto.Equal(state, sent) {
			if err := sendState(state, sent == nil); err != nil {
				return err
			}
			sent = state
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-changed:
		}
	}
}
