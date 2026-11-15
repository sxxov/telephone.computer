package chats

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// ErrNotRemembered is why a Remember whose run made nothing, because the model's spend limit stopped it or another
// failure did, answers Unavailable.
var ErrNotRemembered = errors.New("the server could not make the memory now: call again after Retry-After")

// Remember runs the request's message as a live window of its own, keyed by RememberKey, through UploadWindow's
// admission, flight and lane, with ingest's Remember naming it, so the model is asked to keep it however it was
// processed before (ME-5). It waits for the run, as long as the call may (RFC §7.3's interactive deadline is the
// client's), and answers the memories it made once the bucket holds them. A Remember writes a receipt, as a window
// does, so a call again for the message at the same revision joins the run in flight, or answers what it made, none
// included, without asking the model; only once every memory it made is deleted does it ask again (remembered), and
// committed_windows counts its message once.
func (s *Service) Remember(ctx context.Context, req apiv1server.RememberRequest) (*apiv1.RememberResponse, error) {
	user := session.CallerOf(ctx).User
	window := apiv1server.UploadWindowRequest{WindowKey: RememberKey(req.ChatKey, req.Message), ChatKey: req.ChatKey,
		Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Messages: []apiv1server.WindowMessage{req.Message},
		Context: req.Context, Participants: req.Participants, Self: req.Self}
	g, committed, err := s.granted(ctx, user, req.ChatKey, window.WindowKey)
	if err != nil {
		return nil, err
	}
	made, found, err := s.made(ctx, user, window.WindowKey)
	if err != nil {
		return nil, err
	}
	if !found {
		f, err := s.admit(ctx, user, window, req.Message.Id, g, committed > 0)
		if err != nil {
			return nil, err
		}
		select {
		case <-f.done:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		if o := f.outcome; o.failed != nil {
			return nil, retried(connect.CodeUnavailable, ErrNotRemembered,
				time.Duration(o.failed.GetPending().GetRetryAfterMs())*time.Millisecond)
		}
		if made, _, err = s.made(ctx, user, window.WindowKey); err != nil {
			return nil, err
		}
	}
	if err := s.copies.Hold(ctx, user); err != nil {
		return nil, err
	}
	return &apiv1.RememberResponse{Memories: made}, nil
}

// RememberKey is the key of a Remember of message in chat: its run's, and the window_key of the memories it makes,
// apart from every window's (shared/window's Key), so a Remember never joins or answers as a window of the message.
func RememberKey(chat string, message apiv1server.WindowMessage) string {
	return digest.Sum(digest.RememberKey, []any{chat, message.Id, message.Revision})
}

// made is what user's Remember keyed key made, as the API shows it, and whether that answers it (remembered).
func (s *Service) made(ctx context.Context, user, key string) (made []*apiv1.Memory, found bool, err error) {
	err = s.read(ctx, user, func(q *tenantdb.Queries) error {
		_, ids, ok, err := remembered(ctx, q, key)
		if err != nil {
			return err
		}
		found = ok
		made, err = composed(ctx, q, ids)
		return err
	})
	return made, found, err
}

// read reads user's tenant file in one transaction, fn's.
func (s *Service) read(ctx context.Context, user string, fn func(*tenantdb.Queries) error) error {
	f, release, err := s.tenants.Open(ctx, user)
	if err != nil {
		return err
	}
	defer s.let(ctx, release)
	return f.Read(ctx, func(tx *sql.Tx) error { return fn(tenantdb.New(tx)) })
}
