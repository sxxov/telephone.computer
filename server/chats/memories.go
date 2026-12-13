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
	"telephone.computer/server/suggest"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// Memories serves MemoryService: the caller's own memories, in their tenant file. No Space decides a read of one's
// own, so a Space's expiry takes none away (ME-7); Space members' reads go through authz.
type Memories struct{ s *Service }

// NewMemories returns MemoryService over s's tenant files, deleting as ChatService's deletes do.
func NewMemories(s *Service) Memories { return Memories{s} }

// List returns a page of the caller's memories of a chat, newest first, after the request's cursor.
func (m Memories) List(ctx context.Context, req apiv1server.MemoryServiceListRequest) (
	*apiv1.MemoryServiceListResponse, error,
) {
	at, id := int64(math.MaxInt64), ""
	if req.After.Id != "" {
		at, id = req.After.CreatedAt.UnixMilli(), req.After.Id
	}
	var page []*apiv1.Memory
	err := m.s.readTenant(ctx, session.ReadCaller(ctx).User, func(q *tenantdb.Queries) error {
		ids, err := q.ListChatPage(ctx, tenantdb.ListChatPageParams{ChatKey: req.ChatKey, CreatedAt: at, ID: id,
			Limit: int64(req.Limit)})
		if err == nil {
			page, err = buildMemories(ctx, q, ids)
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
	err := m.s.readTenant(ctx, session.ReadCaller(ctx).User, func(q *tenantdb.Queries) error {
		ids, err := q.ListCitingMemories(ctx, tenantdb.ListCitingMemoriesParams{ChatKey: req.ChatKey, Ids: req.MessageIds})
		if err != nil {
			return err
		}
		citing, err = buildMemories(ctx, q, ids)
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

// Delete deletes one of the caller's memories, and answers once the bucket holds it, as ChatService's deletes do,
// invalidating its chat's suggestions around it. A memory there is none of deletes nothing and invalidates nothing.
func (m Memories) Delete(ctx context.Context, req apiv1server.MemoryServiceDeleteRequest) (
	*apiv1.MemoryServiceDeleteResponse, error,
) {
	user := session.ReadCaller(ctx).User
	var inv suggest.Invalidation
	if err := m.s.readTenant(ctx, user, func(q *tenantdb.Queries) error {
		rows, err := q.ListMemories(ctx, []string{req.Id})
		if len(rows) > 0 {
			inv = suggest.Invalidation{Chat: suggest.Chat{Owner: user, Key: rows[0].ChatKey}, Memories: true}
		}
		return err
	}); err != nil {
		return nil, err
	}
	if err := m.s.eraseTenant(ctx, user, inv, func(q *tenantdb.Queries) error {
		return forgetMemories(ctx, q, []string{req.Id})
	}); err != nil {
		return nil, err
	}
	return &apiv1.MemoryServiceDeleteResponse{}, nil
}

// buildMemories returns the memories ids name, read through q, as the API shows them, in the order of ids: each with
// its sources, the memories that superseded it, and its state (classifyState). An id with no memory is left out.
// Content stays unset: no server response carries a content field, and the content analyzer refuses the write.
func buildMemories(ctx context.Context, q *tenantdb.Queries, ids []string) ([]*apiv1.Memory, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := q.ListMemories(ctx, ids)
	if err != nil {
		return nil, err
	}
	cited, err := q.ListCitations(ctx, ids)
	if err != nil {
		return nil, err
	}
	replaced, err := q.ListReplacedBy(ctx, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]*apiv1.Memory, len(rows))
	for _, row := range rows {
		byID[row.ID] = &apiv1.Memory{Id: row.ID, ChatKey: row.ChatKey,
			SourceStart: timestamppb.New(time.UnixMilli(row.SourceStart)),
			SourceEnd:   timestamppb.New(time.UnixMilli(row.SourceEnd)),
			CreatedAt:   timestamppb.New(time.UnixMilli(row.CreatedAt))}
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
	for _, row := range rows {
		m := byID[row.ID]
		m.State = classifyState(row.Active, len(m.ReplacedBy) > 0)
	}
	memories := make([]*apiv1.Memory, 0, len(rows))
	for _, id := range ids {
		if m := byID[id]; m != nil {
			memories = append(memories, m)
		}
	}
	return memories, nil
}

// classifyState returns the state of a memory that is active or not, and that a memory supersedes or not. An inactive
// memory nothing supersedes is one an edit invalidated, as nothing else turns a memory inactive; one that is superseded
// stays so though an edit invalidated it too, so its Replaced by stays shown (ME-2).
func classifyState(active, superseded bool) apiv1.MemoryState {
	switch {
	case active:
		return apiv1.MemoryState_MEMORY_STATE_CURRENT
	case superseded:
		return apiv1.MemoryState_MEMORY_STATE_SUPERSEDED
	}
	return apiv1.MemoryState_MEMORY_STATE_INVALIDATED
}
