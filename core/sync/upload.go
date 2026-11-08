package sync

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/direct"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

const (
	// liveWait is how long a live upload in the foreground waits for its processing (RFC §7.3), so its summary
	// arrives in the answer.
	liveWait = 20 * time.Second
	// pendingMin is the soonest a window the server has no receipt for uploads again, whatever the server asks.
	pendingMin = time.Second
	// backoffMin is the wait after a window's first failed upload, which doubles with each failure in a row up to
	// backoffMax.
	backoffMin = 5 * time.Second
	backoffMax = time.Hour
)

// upload uploads up to passUploads windows of the chats of keys that are due, in DueUploads' order, one at a time.
// After a Kick it first makes due each window a failed upload holds back.
func (s *Sync) upload(ctx context.Context, keys string, foreground bool) error {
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
		due, err = q.DueUploads(ctx, coredb.DueUploadsParams{Now: time.Now().UnixMilli(), Keys: keys, Limit: passUploads})
		return err
	}); err != nil {
		return err
	}
	for _, u := range due {
		if err := s.uploadOne(ctx, u, foreground); errors.Is(err, errUnreachable) {
			return nil
		} else if err != nil {
			return err
		}
	}
	return nil
}

// errUnreachable ends a pass whose upload could not reach the server: the next would fail alike.
var errUnreachable = errors.New("the server cannot be reached")

// uploadOne uploads u as its messages stand now, and records the answer: a receipt forgets the window, and anything
// else keeps it until its next upload. A window with no message left to cite is forgotten unsent.
//
// The answer decides when that is: when the server asked (asked), or after a backoff that doubles with each failure
// in a row, which a Kick cuts short. A failure to reach the server ends the pass once it is recorded, since the next
// window would fail alike; an upload never made, because the pass ended or the device cannot authenticate, ends it
// with the window as it was.
func (s *Sync) uploadOne(ctx context.Context, u coredb.DueUploadsRow, foreground bool) error {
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
	case err == nil && res.GetReceipt() != nil:
		return s.store.Write(ctx, func(q *coredb.Queries) error { return q.AcknowledgeUpload(ctx, u.ID) })
	}
	if wait, named := asked(res, refused); named {
		return s.store.Write(ctx, func(q *coredb.Queries) error {
			return q.UploadPending(ctx, coredb.UploadPendingParams{WindowKey: req.WindowKey,
				NextAt: time.Now().Add(wait).UnixMilli(), ID: u.ID})
		})
	}
	if err := s.store.Write(ctx, func(q *coredb.Queries) error {
		return q.UploadFailed(ctx, coredb.UploadFailedParams{WindowKey: req.WindowKey,
			NextAt: time.Now().Add(backoff(u.Failures)).UnixMilli(), ID: u.ID})
	}); err != nil {
		return err
	}
	if refused != nil && (refused.Code() == connect.CodeUnavailable || refused.Code() == connect.CodeDeadlineExceeded) {
		return errUnreachable
	}
	return nil
}

// asked is how long the server asked to wait before it is sent the window again, when it named a time: a pending
// answer's delay, at least pendingMin, or a quota refusal's Retry-After. Neither is a failure.
func asked(res *apiv1.UploadWindowResponse, refused *connect.Error) (time.Duration, bool) {
	if pending := res.GetPending(); pending != nil {
		return max(time.Duration(pending.GetRetryAfterMs())*time.Millisecond, pendingMin), true
	}
	if refused != nil && refused.Code() == connect.CodeResourceExhausted {
		if after := direct.RetryAfter(refused.Meta()); after >= 0 {
			return after, true
		}
	}
	return 0, false
}

// backoff is the wait after a window's failed upload that follows failures failures in a row. Ten doublings pass
// backoffMax, so the shift stops there.
func backoff(failures int64) time.Duration {
	return min(backoffMin<<min(failures, 10), backoffMax)
}
