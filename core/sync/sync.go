// Package sync is the core's side of our server (RFC §5.7): its one client, the planner that cuts each chat's new
// messages into memory windows, and the upload queue that keeps each window in core.sqlite until the server's receipt.
package sync

import (
	"context"
	"errors"
	"sync/atomic"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
)

// passUploads bounds the uploads of one pass, so new live messages are planned between a backlog's uploads.
const passUploads = 8

// Sync is the core's memory windows (RFC §5.7): it plans the new messages of each chat the server takes windows of
// into upload rows in core.sqlite, and uploads each window until the server's receipt. The rows are the queue, so a
// window outlives the core's process, the server's restart and a lost connection alike. One pass runs at a time.
type Sync struct {
	store  *store.Store
	client *Client
	host   corev1.PlatformHostService
	// turn holds a token while a pass runs. It is a channel, so a pass waiting for one ends with its context.
	turn chan struct{}
	// kick holds a token while a KickRun waits for Run.
	kick chan struct{}
	// retry is set from a KickRun until the next pass makes what failures held back due.
	retry atomic.Bool
	// stale is set from a KickRun, or a refusal of a chat as in no active Space, until Run reads the server's state again.
	stale atomic.Bool
	// session counts the device's sessions that have ended (endSession), so a state read in one is never used in the
	// next.
	session atomic.Uint64
}

// New returns the memory windows of core.sqlite, uploaded through client. host names the device's time zone, in which
// a window's day ends.
func New(s *store.Store, client *Client, host corev1.PlatformHostService) *Sync {
	return &Sync{store: s, client: client, host: host, turn: make(chan struct{}, 1), kick: make(chan struct{}, 1)}
}

// Pass plans the new messages of the chats assigned, those the server funds, then uploads up to passUploads of their
// windows that are due, live first and the most recently active chats first. It returns when their next window is due:
// by now when more are due already, zero when none waits. In the foreground a live upload waits for its processing
// (liveWait), so its summary arrives in the answer.
//
// It ends early with ctx, which bounds every call it makes, and with an upload that cannot reach the server, which
// records the failure and is no error of the pass's; either leaves the rest due for the next pass. After an upload that
// could not reach the server, that pass is due no sooner than uploadBackoffMin from now, so a server that is down or
// serves no uploads meets one window a pass, never every window due back to back. An upload the device cannot
// authenticate, with a keychain it cannot read or with a session the server revoked, ends the pass with its error and
// leaves the window as it was. Signed out, it ends the pass with ErrSignedOut, and forgets every window and every
// chat's plan, the user's who signed out. A pass on a state read in a session that has since ended (StartSession,
// CloseSession) plans and uploads nothing, and fails with errSessionEnded.
func (s *Sync) Pass(ctx context.Context, assigned AssignedState, foreground bool) (time.Time, error) {
	select {
	case s.turn <- struct{}{}:
	case <-ctx.Done():
		return time.Time{}, context.Cause(ctx)
	}
	defer func() { <-s.turn }()
	if assigned.session != s.session.Load() {
		return time.Time{}, errSessionEnded
	}
	keys, err := s.readAssignedStateKeys(ctx, assigned)
	if err != nil {
		return time.Time{}, err
	}
	if err := s.planChats(ctx, keys, assigned.etag); err != nil {
		return time.Time{}, err
	}
	err = s.uploadDue(ctx, keys, assigned.etag, foreground)
	unreachable := errors.Is(err, errUnreachable)
	if err != nil && !unreachable {
		return time.Time{}, err
	}
	var next int64
	if err := s.store.Read(ctx, func(q *coredb.Queries) (err error) {
		next, err = q.FindNextUpload(ctx, keys)
		return err
	}); err != nil || next == 0 {
		return time.Time{}, err
	}
	due := time.UnixMilli(next)
	if floor := time.Now().Add(uploadBackoffMin); unreachable && due.Before(floor) {
		due = floor
	}
	return due, nil
}
