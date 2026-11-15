package chats

import (
	"cmp"
	"context"
	"math"
	"slices"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	tenantdb "telephone.computer/server/store/tenant/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Memories serves MemoryService: the caller's own memories, in their tenant file. No Space decides a read of one's
// own, so a Space's expiry takes none away (ME-7); Space members' reads go through authz (V2-19's search).
type Memories struct{ s *Service }

// Memories is MemoryService over the Service's tenant files, deleting as ChatService's deletes do.
func (s *Service) Memories() Memories { return Memories{s} }

// List returns a page of the caller's memories of a chat, newest first, after the request's cursor.
func (m Memories) List(ctx context.Context, req apiv1server.MemoryServiceListRequest) (
	*apiv1.MemoryServiceListResponse, error,
) {
	at, id := int64(math.MaxInt64), ""
	if req.After.Id != "" {
		at, id = req.After.CreatedAt.UnixMilli(), req.After.Id
	}
	var page []*apiv1.Memory
	err := m.s.read(ctx, session.CallerOf(ctx).User, func(q *tenantdb.Queries) error {
		ids, err := q.ChatPage(ctx, tenantdb.ChatPageParams{ChatKey: req.ChatKey, CreatedAt: at, ID: id,
			Limit: int64(req.Limit)})
		if err == nil {
			page, err = composed(ctx, q, ids)
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.MemoryServiceListResponse{Memories: page}, nil
}

// BySources returns the caller's memories of a chat citing any of the request's messages, oldest first, each once.
func (m Memories) BySources(ctx context.Context, req apiv1server.BySourcesRequest) (*apiv1.BySourcesResponse, error) {
	var citing []*apiv1.Memory
	err := m.s.read(ctx, session.CallerOf(ctx).User, func(q *tenantdb.Queries) error {
		cited, err := q.Citing(ctx, tenantdb.CitingParams{ChatKey: req.ChatKey, Ids: req.MessageIds})
		if err != nil {
			return err
		}
		var ids []string
		for _, c := range cited {
			if !slices.Contains(ids, c.MemoryID) {
				ids = append(ids, c.MemoryID)
			}
		}
		citing, err = composed(ctx, q, ids)
		return err
	})
	if err != nil {
		return nil, err
	}
	slices.SortFunc(citing, func(a, b *apiv1.Memory) int {
		return cmp.Or(a.GetCreatedAt().AsTime().Compare(b.GetCreatedAt().AsTime()), cmp.Compare(a.GetId(), b.GetId()))
	})
	return &apiv1.BySourcesResponse{Memories: citing}, nil
}

// Delete deletes one of the caller's memories, and answers once the bucket holds it, as ChatService's deletes do.
func (m Memories) Delete(ctx context.Context, req apiv1server.MemoryServiceDeleteRequest) (
	*apiv1.MemoryServiceDeleteResponse, error,
) {
	if err := m.s.erase(ctx, session.CallerOf(ctx).User, func(q *tenantdb.Queries) error {
		return q.DeleteMemories(ctx, []string{req.Id})
	}); err != nil {
		return nil, err
	}
	return &apiv1.MemoryServiceDeleteResponse{}, nil
}

// composed is the memories ids name, read through q, as the API shows them, in the order of ids: each with its
// sources, the memories that superseded it, and whether it is current. An id with no memory is left out. Content stays
// unset: no server response carries a content field yet, and the content analyzer refuses the write, so how a memory's
// text reaches its owner waits for proposal 0020's ruling.
func composed(ctx context.Context, q *tenantdb.Queries, ids []string) ([]*apiv1.Memory, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := q.Memories(ctx, ids)
	if err != nil {
		return nil, err
	}
	cited, err := q.Citations(ctx, ids)
	if err != nil {
		return nil, err
	}
	replaced, err := q.ReplacedBy(ctx, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]*apiv1.Memory, len(rows))
	for _, row := range rows {
		byID[row.ID] = &apiv1.Memory{Id: row.ID, ChatKey: row.ChatKey,
			SourceStart: timestamppb.New(time.UnixMilli(row.SourceStart)),
			SourceEnd:   timestamppb.New(time.UnixMilli(row.SourceEnd)),
			CreatedAt:   timestamppb.New(time.UnixMilli(row.CreatedAt)),
			Current:     row.Active}
	}
	for _, c := range cited {
		if m := byID[c.MemoryID]; m != nil {
			m.Sources = append(m.Sources, &apiv1.MemorySource{MessageId: c.MessageID, Revision: c.Revision})
		}
	}
	for _, r := range replaced {
		if m := byID[r.SupersededID]; m != nil {
			m.ReplacedBy = append(m.ReplacedBy, r.MemoryID)
		}
	}
	memories := make([]*apiv1.Memory, 0, len(rows))
	for _, id := range ids {
		if m := byID[id]; m != nil {
			memories = append(memories, m)
		}
	}
	return memories, nil
}
