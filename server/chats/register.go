package chats

import (
	"context"
	"database/sql"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/identity/session"
	controldb "telephone.computer/server/store/control/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// RegisterChats keeps the request's chats as the caller's, each its chat key and canonical id, in one control
// transaction: what Select All will freeze into the list of the caller's other chats (C55), and doorbells follow (RFC
// §7.8). A chat registered already keeps its first registration. It changes nothing GetState shows, so no state
// version moves. The account's own id is read by the staging payment bypass alone (BI-8), which is not built; it is
// never kept.
func (s *Service) RegisterChats(ctx context.Context, req apiv1server.RegisterChatsRequest) (
	*apiv1.RegisterChatsResponse, error,
) {
	user := session.ReadCaller(ctx).User
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		q, now := controldb.New(tx), time.Now().UnixMilli()
		for _, chat := range req.Chats {
			if err := q.RegisterChat(ctx, controldb.RegisterChatParams{
				OwnerID: user, ChatKey: chat.ChatKey, CanonicalID: chat.CanonicalId, RegisteredAt: now,
			}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &apiv1.RegisterChatsResponse{}, nil
}
