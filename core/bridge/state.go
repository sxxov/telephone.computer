package bridge

import (
	"context"
	"encoding/json"

	"maunium.net/go/mautrix/event"

	coredb "telephone.computer/core/store/gen"
)

// roomState is the room state a chat keeps, as state events set it: a field is nil until one does.
type roomState struct {
	title, avatar, kind, capabilities *string
	powerLevels                       *roomPowerLevels
	membership                        *event.Membership
}

// roomPowerLevels is a room's power levels as stored: whole, so bridgev2 is answered them as they stand (GetPowerLevels),
// with the level a message needs and the user's own, which decide whether the user may post.
type roomPowerLevels struct {
	json    string
	message int
	own     int
}

// readEvent reads one state event's content into the state, if the chat keeps it: the room's name, its avatar, the
// room type bridgev2 puts in its bridge info, its features, which are the chat's capabilities, its power levels, and
// the user's own membership.
func (s *roomState) readEvent(t event.Type, stateKey string, parsed any) error {
	switch c := parsed.(type) {
	case *event.RoomNameEventContent:
		s.title = &c.Name
	case *event.RoomAvatarEventContent:
		s.avatar = new(string(c.URL))
	case *event.BridgeEventContent:
		if t == event.StateBridge {
			s.kind = &c.BeeperRoomTypeV2
		}
	case *event.RoomFeatures:
		features, err := json.Marshal(c)
		if err != nil {
			return err
		}
		s.capabilities = new(string(features))
	case *event.PowerLevelsEventContent:
		return s.readPowerLevels(c)
	case *event.MemberEventContent:
		// An invite is the first half of a join: bridgev2 sends the join right after, and the chat takes only the
		// second, so a send never meets the user as invited.
		if stateKey == UserID.String() && c.Membership != event.MembershipInvite {
			s.membership = &c.Membership
		}
	}
	return nil
}

func (s *roomState) readPowerLevels(levels *event.PowerLevelsEventContent) error {
	stored, err := json.Marshal(levels)
	if err != nil {
		return err
	}
	s.powerLevels = &roomPowerLevels{json: string(stored), message: levels.GetEventLevel(event.EventMessage),
		own: levels.GetUserLevel(UserID)}
	return nil
}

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
		if err := q.SetChatCapabilities(ctx, coredb.SetChatCapabilitiesParams{ID: chat, Capabilities: *s.capabilities}); err != nil {
			return err
		}
	}
	return s.writeRules(ctx, q, chat)
}

// writeRules writes what the state holds of who may post.
func (s *roomState) writeRules(ctx context.Context, q *coredb.Queries, chat int64) error {
	if s.powerLevels != nil {
		err := q.SetChatPowerLevels(ctx, coredb.SetChatPowerLevelsParams{ID: chat, PowerLevels: s.powerLevels.json,
			MessageLevel: int64(s.powerLevels.message), OwnLevel: int64(s.powerLevels.own)})
		if err != nil {
			return err
		}
	}
	if s.membership != nil {
		return q.SetChatMembership(ctx, coredb.SetChatMembershipParams{ID: chat, Membership: string(*s.membership)})
	}
	return nil
}
