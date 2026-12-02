package chats

import (
	"context"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	tenantdb "telephone.computer/server/store/tenant/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// DeleteSource records the request's messages as deleted and deletes every memory of the caller's citing one, in one
// tenant transaction (RFC §7.3), and answers once the bucket holds it (erase). A window that still carries one drops
// it: before its pipeline, from deleted_sources, or as it commits (make). The rows are stamped with the server's clock
// as it writes them.
func (s *Service) DeleteSource(ctx context.Context, req apiv1server.DeleteSourceRequest) (
	*apiv1.DeleteSourceResponse, error,
) {
	err := s.erase(ctx, session.ReadCaller(ctx).User, func(q *tenantdb.Queries) error {
		at := commitTime()
		for _, id := range req.MessageIds {
			if err := q.AddDeleted(ctx, tenantdb.AddDeletedParams{
				ChatKey: req.ChatKey, MessageID: id, DeletedAt: at,
			}); err != nil {
				return err
			}
		}
		ids, err := q.ListCitingMemories(ctx, tenantdb.ListCitingMemoriesParams{ChatKey: req.ChatKey, Ids: req.MessageIds})
		if err != nil {
			return err
		}
		return forget(ctx, q, ids)
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.DeleteSourceResponse{}, nil
}

// ClearMemories deletes every memory of the caller's chat (ME-6), and answers once the bucket holds it (erase). The
// processed set stays, so the chat's messages processed before make no memory again.
func (s *Service) ClearMemories(ctx context.Context, req apiv1server.ClearMemoriesRequest) (
	*apiv1.ClearMemoriesResponse, error,
) {
	if err := s.erase(ctx, session.ReadCaller(ctx).User, func(q *tenantdb.Queries) error {
		return q.ClearChat(ctx, req.ChatKey)
	}); err != nil {
		return nil, err
	}
	return &apiv1.ClearMemoriesResponse{}, nil
}

// forget deletes the memories ids names, through q, and makes current again each memory one of them superseded that no
// memory left supersedes: a delete invalidates only the memories citing what it deletes (ME-3), so what one of them
// replaced, citing none of it, is replaced no more. A memory goes whole: its row, its citations and its
// supersessions, and secure_delete zeroes its bytes.
func forget(ctx context.Context, q *tenantdb.Queries, ids []string) error {
	replaced, err := q.ListSupersededBy(ctx, ids)
	if err != nil {
		return err
	}
	if err := q.DeleteMemories(ctx, ids); err != nil {
		return err
	}
	return q.Reinstate(ctx, replaced)
}

// forgetMemories turns the memories ids names inactive for good, through q, as an edit of a message they cite does
// (ME-3): they stay, as history, and replace nothing (Unsupersede), so each memory one of them superseded that no
// memory left supersedes is current again, as forget makes it. A memory that superseded one of them keeps doing so,
// which the app shows as its Replaced by (ME-2); a later delete of it leaves that one inactive, as Reinstate passes
// over what an edit invalidated.
func forgetMemories(ctx context.Context, q *tenantdb.Queries, ids []string) error {
	replaced, err := q.ListSupersededBy(ctx, ids)
	if err != nil {
		return err
	}
	if err := q.Unsupersede(ctx, ids); err != nil {
		return err
	}
	if err := q.Invalidate(ctx, ids); err != nil {
		return err
	}
	return q.Reinstate(ctx, replaced)
}
