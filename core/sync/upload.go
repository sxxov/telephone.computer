package sync

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/backoff"
	"telephone.computer/shared/direct"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

const (
	// liveWait is how long a live upload in the foreground waits for its processing (RFC §7.3), so its summary
	// arrives in the answer: within the request's bound (apiv1.UploadWindowRequest_WaitMsLte).
	liveWait = 20 * time.Second
	// backoffMin is the wait after a window's first failed upload, which doubles with each failure in a row up to
	// backoffMax.
	backoffMin = 5 * time.Second
	backoffMax = time.Hour
)

// upload uploads up to passUploads windows of the chats of keys that are due, in DueUploads' order, one at a time.
// After a Kick it first makes due each window a failed upload holds back. A chat the server refuses as in no active
// Space ends it, and has Run read the server's state before its next pass (stale): a newer state forgets each chat it
// no longer assigns, so no other chat's window is refused alike. An upload that could not reach the server ends it with
// errUnreachable, once the failure is recorded. Signed out, it forgets every window and plan (signedOut).
func (s *Sync) upload(ctx context.Context, keys, etag string, foreground bool) error {
	if s.retry.Swap(false) {
		if err := s.store.Write(ctx, func(q *coredb.Queries) error {
			return q.RetryFailedUploads(ctx, time.Now().UnixMilli())
		}); err != nil {
			s.retry.Store(true)
			return err
		}
	}
	var due []coredb.DueUploadsRow
	if err := s.store.Read(ctx, func(q *coredb.Queries) (err error) {
		due, err = q.DueUploads(ctx, coredb.DueUploadsParams{Live: apiv1.WindowKind_WINDOW_KIND_LIVE,
			Now: time.Now().UnixMilli(), Keys: keys, Limit: passUploads})
		return err
	}); err != nil {
		return err
	}
	for _, u := range due {
		switch err := s.uploadOne(ctx, u, etag, foreground); {
		case errors.Is(err, errNotAssigned):
			s.stale.Store(true)
			return nil
		case errors.Is(err, ErrSignedOut):
			return errors.Join(err, s.signedOut(ctx))
		case err != nil:
			return err
		}
	}
	return nil
}

// signedOut forgets every window, unsent, every chat's plan and the server's state, in one write: they are the user's
// who signed out, and no window of theirs goes to the next user's account. A chat the next user's state lists plans
// afresh.
func (s *Sync) signedOut(ctx context.Context) error {
	return s.store.Write(ctx, func(q *coredb.Queries) error {
		if err := forgetEveryWindow(ctx, q); err != nil {
			return err
		}
		return q.ForgetServerState(ctx)
	})
}

// forgetEveryWindow forgets every window, unsent, and every chat's plan, held or not, as a user's who is gone: signed
// out, or signed in again as another user (Refresh).
func forgetEveryWindow(ctx context.Context, q *coredb.Queries) error {
	if err := q.ForgetEveryUpload(ctx); err != nil {
		return err
	}
	return q.ForgetEveryPlan(ctx)
}

var (
	// errUnreachable ends a pass whose upload could not reach the server: the next would fail alike.
	errUnreachable = errors.New("the server cannot be reached")
	// errNotAssigned ends a pass whose upload the server refused as of a chat in no active Space of the user's: the
	// state the device holds is behind the server's, and the next upload may be refused alike until the device reads
	// it again.
	errNotAssigned = errors.New("the server takes no windows of the chat")
)

// uploadOne uploads u as its messages stand now, and records the answer: a receipt forgets the window, and anything
// else keeps it until its next upload. A window with no message left to cite is forgotten unsent, and so is one the
// server refuses as invalid or in its state, which no upload of the same messages changes.
//
// The answer decides when that is: when the server asked (asked), or after a backoff that doubles with each failure
// in a row, which a Kick cuts short. A failure to reach the server ends the pass once it is recorded, since the next
// window would fail alike; so does a server that serves no uploads (Unimplemented, as before the memory pipeline
// does), which waits backoffMax, kept as a time the server named, so that neither the next pass nor a Kick sends
// windows over and over to a server that makes no memories of them. An upload never made, because the pass ended or
// the device cannot authenticate, ends it with the window as it was. A refusal of the chat as in no active Space
// holds it (refuseChat) and ends the pass.
func (s *Sync) uploadOne(ctx context.Context, u coredb.DueUploadsRow, etag string, foreground bool) error {
	req, err := s.store.Window(ctx, u)
	if err != nil {
		return err
	}
	if req == nil {
		return s.store.Write(ctx, func(q *coredb.Queries) error { return q.AcknowledgeUpload(ctx, u.ID) })
	}
	if foreground && u.Kind == apiv1.WindowKind_WINDOW_KIND_LIVE {
		req.WaitMs = uint32(liveWait / time.Millisecond)
	}
	res, err := s.client.UploadWindow(ctx, req)
	var refused *connect.Error
	switch {
	case ctx.Err() != nil:
		return context.Cause(ctx)
	case err != nil && (!errors.As(err, &refused) || refused.Code() == connect.CodeUnauthenticated):
		return err
	case err == nil && res.GetReceipt() != nil,
		refused != nil && (refused.Code() == connect.CodeInvalidArgument || refused.Code() == connect.CodeFailedPrecondition):
		return s.store.Write(ctx, func(q *coredb.Queries) error { return q.AcknowledgeUpload(ctx, u.ID) })
	case refused != nil && refused.Code() == connect.CodePermissionDenied:
		return s.refuseChat(ctx, u.ChatID, etag)
	}
	wait, named := asked(res, refused)
	unserved := refused != nil && refused.Code() == connect.CodeUnimplemented
	switch {
	case unserved:
		wait, named = backoffMax, true
	case !named:
		wait = backoff.Doubling(backoffMin, backoffMax, u.Failures+1)
	}
	if err := s.store.Write(ctx, func(q *coredb.Queries) error {
		next := time.Now().Add(wait).UnixMilli()
		if named {
			return q.UploadPending(ctx, coredb.UploadPendingParams{WindowKey: req.WindowKey, NextAt: next, ID: u.ID})
		}
		return q.UploadFailed(ctx, coredb.UploadFailedParams{WindowKey: req.WindowKey, NextAt: next, ID: u.ID})
	}); err != nil {
		return err
	}
	if unserved || refused != nil &&
		(refused.Code() == connect.CodeUnavailable || refused.Code() == connect.CodeDeadlineExceeded) {
		return errUnreachable
	}
	return nil
}

// refuseChat forgets every window of a chat the server refused as in no active Space of the user's, and holds the
// chat under etag, that of the state that listed it, so it plans nothing until another state lists it (RefuseChat);
// then it ends the pass (errNotAssigned). No window of the chat is sent again on the state that listed it, a read of
// it again that is Not Modified included; any change to the answer, a renewal that bumps no version included, changes
// its ETag and frees the chat.
func (s *Sync) refuseChat(ctx context.Context, chatID int64, etag string) error {
	if err := s.store.Write(ctx, func(q *coredb.Queries) error {
		if err := q.ForgetUploads(ctx, chatID); err != nil {
			return err
		}
		return q.RefuseChat(ctx, coredb.RefuseChatParams{Etag: etag, ChatID: chatID})
	}); err != nil {
		return err
	}
	return errNotAssigned
}

// asked is how long the server asked to wait before it is sent the window again, when it named a time: a pending
// answer's delay, which the schema holds to at least a second, or a quota refusal's Retry-After. Neither is a failure.
func asked(res *apiv1.UploadWindowResponse, refused *connect.Error) (time.Duration, bool) {
	if pending := res.GetPending(); pending != nil {
		return time.Duration(pending.GetRetryAfterMs()) * time.Millisecond, true
	}
	if refused != nil && refused.Code() == connect.CodeResourceExhausted {
		if after := direct.RetryAfter(refused.Meta()); after >= 0 {
			return after, true
		}
	}
	return 0, false
}
