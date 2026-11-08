package bridge

import (
	"context"

	"go.mau.fi/util/ptr"
	"maunium.net/go/mautrix/event"

	coredb "telephone.computer/core/store/gen"
)

// roomState is the room state a chat keeps, as state events set it: a field is nil until one does.
type roomState struct{ title, avatar, kind, capabilities *string }

// take reads one state event's content into the state, if the chat keeps it: the room's name, its avatar, the room
// type bridgev2 puts in its bridge info, and its features, which are the chat's capabilities.
func (s *roomState) take(t event.Type, parsed any) error {
	switch c := parsed.(type) {
	case *event.RoomNameEventContent:
		s.title = &c.Name
	case *event.RoomAvatarEventContent:
		s.avatar = ptr.Ptr(string(c.URL))
	case *event.BridgeEventContent:
		if t == event.StateBridge {
			s.kind = &c.BeeperRoomTypeV2
		}
	case *event.RoomFeatures:
		features, err := capabilities(c)
		if err != nil {
			return err
		}
		s.capabilities = &features
	}
	return nil
}

// write sets the fields the state holds on the chat.
func (s *roomState) write(ctx context.Context, q *coredb.Queries, chat int64) error {
	if s.title != nil {
		if err := q.SetChatTitle(ctx, coredb.SetChatTitleParams{ID: chat, Title: *s.title}); err != nil {
			return err
		}
	}
	if s.avatar != nil {
		if err := q.SetChatAvatar(ctx, coredb.SetChatAvatarParams{ID: chat, Avatar: *s.avatar}); err != nil {
			return err
		}
	}
	if s.kind != nil {
		if err := q.SetChatKind(ctx, coredb.SetChatKindParams{ID: chat, Kind: *s.kind}); err != nil {
			return err
		}
	}
	if s.capabilities != nil {
		return q.SetChatCapabilities(ctx, coredb.SetChatCapabilitiesParams{ID: chat, Capabilities: *s.capabilities})
	}
	return nil
}
