package chats

import (
	"context"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Remember runs the request's message as a live window of its own, keyed by RememberKey, through UploadWindow's
// admission, flight and lane, with ingest's Remember naming it, so the model is asked to keep it however it was
// processed before (ME-5). It waits for the run, as long as the call may (RFC §7.3's interactive deadline is the
// client's), and answers the memories it made once the bucket holds them. A Remember writes a receipt, as a window
// does, so a call again for the message at the same revision joins the run in flight, or answers what it made, none
// included, without asking the model; only once every memory it made is deleted does it ask again
// (readRememberReceipt), and committed_windows counts its message once.
func (s *Service) Remember(ctx context.Context, req apiv1server.RememberRequest) (apiv1server.RememberResponse, error) {
	user := session.ReadCaller(ctx).User
	window := apiv1server.UploadWindowRequest{WindowKey: RememberKey(req.ChatKey, req.Message), ChatKey: req.ChatKey,
		Kind: apiv1.WindowKind_WINDOW_KIND_LIVE, Messages: []apiv1server.WindowMessage{req.Message},
		Context: req.Context, Participants: req.Participants, Self: req.Self}
	g, committed, err := s.checkGrant(ctx, user, req.ChatKey, window.WindowKey)
	if err != nil {
		return apiv1server.RememberResponse{}, err
	}
	made, found, err := s.readRememberedMemories(ctx, user, window.WindowKey)
	if err != nil {
		return apiv1server.RememberResponse{}, err
	}
	if !found {
		f, err := s.admit(ctx, user, window, req.Message.Id, g, committed > 0)
		if err != nil {
			return apiv1server.RememberResponse{}, err
		}
		select {
		case <-f.done:
		case <-ctx.Done():
			return apiv1server.RememberResponse{}, ctx.Err()
		}
		if o := f.outcome; o.failed != nil {
			return apiv1server.RememberResponse{}, askRetry(connect.CodeUnavailable, ErrNotRemembered,
				time.Duration(o.failed.GetPending().GetRetryAfterMs())*time.Millisecond)
		}
		if made, _, err = s.readRememberedMemories(ctx, user, window.WindowKey); err != nil {
			return apiv1server.RememberResponse{}, err
		}
	}
	if err := s.copies.Hold(ctx, user); err != nil {
		return apiv1server.RememberResponse{}, err
	}
	return apiv1server.RememberResponse{Memories: made}, nil
}

// RememberKey is the key of a Remember of message in chat: its run's, and the window_key of the memories it makes,
// apart from every window's (shared/window's DeriveKey), so a Remember never joins or answers as a window of the
// message.
func RememberKey(chat string, message apiv1server.WindowMessage) string {
	return digest.Sum(digest.RememberKey, []any{chat, message.Id, message.Revision})
}

// readRememberedMemories returns what user's Remember keyed key made, as the API shows it, and whether that answers
// it (readRememberReceipt).
func (s *Service) readRememberedMemories(ctx context.Context, user, key string) (made []apiv1server.Memory, found bool,
	err error,
) {
	err = s.readTenant(ctx, user, func(q *tenantdb.Queries) error {
		_, ids, ok, err := readRememberReceipt(ctx, q, key)
		if err != nil {
			return err
		}
		found = ok
		made, err = buildMemories(ctx, q, ids)
		return err
	})
	return made, found, err
}

// readRememberReceipt reads the receipt of the Remember keyed key through q, with the memories it made, and says
// whether they answer it: it ran, and made none, or not every one it made is deleted. Once each is (Undo), it runs
// again.
func readRememberReceipt(ctx context.Context, q *tenantdb.Queries, key string) (o outcome, made []string, found bool,
	err error,
) {
	if o, found, err = readReceipt(ctx, q, key); err != nil || !found {
		return o, nil, false, err
	}
	if made, err = q.ListWindowMemories(ctx, key); err != nil {
		return o, nil, false, err
	}
	return o, made, o.summary.Memories == 0 || len(made) > 0, nil
}
