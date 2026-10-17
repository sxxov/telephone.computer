package mobile

import (
	"context"

	"maunium.net/go/mautrix/event"

	"telephone.computer/connector-runtime/readmodel"
)

// Actions of a group's settings (M14) that go to the source. WhatsApp's
// connector is the one with a group to leave or link: it calls whatsmeow's own
// LeaveGroup and GetGroupInviteLink on the account's client, as the connector's
// own membership and invite-link commands do.

// groupAdmin refuses an action only a group's admin may make, from the room
// state the bridge saved, before the source is asked.
func (runtime *Runtime) groupAdmin(ctx context.Context, request chatRef, connectionID, generation string) (readmodel.RoomSettings, error) {
	readers, err := runtime.readerFor(request.Network, connectionID, generation)
	if err != nil {
		return readmodel.RoomSettings{}, err
	}
	settings, err := readmodel.ReadRoomSettings(ctx, readers, runtime.network, request.ConversationID, request.AccountID)
	if err != nil {
		return readmodel.RoomSettings{}, readFailure(err)
	}
	if !settings.Found || !settings.Group || !admin(settings) {
		return settings, refused("only a group admin may do this")
	}
	return settings, nil
}

// nativeReadInviteLink asks WhatsApp for a group's invite link. Only an admin
// of a group chat gets one; anyone else, or a network that has none, is
// refused without asking the source.
func (runtime *Runtime) nativeReadInviteLink(request readInviteLinkRequest) (readInviteLinkResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	var link string
	err := runtime.runSourceAction(request.ConnectionID, request.Generation, chat, "invite", false,
		func(ctx context.Context, target actionTarget) error {
			if target.capture == nil || !target.features.MemberActions[event.MemberActionInvite].Partial() {
				return refused("the source has no invite link")
			}
			jid, err := target.groupJID()
			if err != nil {
				return err
			}
			if _, err := runtime.groupAdmin(ctx, chat, request.ConnectionID, request.Generation); err != nil {
				return err
			}
			link, err = target.capture.inner.GetGroupInviteLink(ctx, jid, false)
			return sourceRefusal(err)
		})
	outcome, err := actionOutcome(err)
	if err != nil {
		return readInviteLinkResponse{}, err
	}
	response := readInviteLinkResponse{Outcome: outcome}
	if outcome == "done" {
		response.Url = &link
	}
	return response, nil
}

// nativeLeaveChat leaves a WhatsApp group on the source. The messages already
// on the phone stay.
func (runtime *Runtime) nativeLeaveChat(request leaveChatRequest) (leaveChatResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	err := runtime.runSourceAction(request.ConnectionID, request.Generation, chat, "leave", true,
		func(ctx context.Context, target actionTarget) error {
			if target.capture == nil || !target.features.MemberActions[event.MemberActionLeave].Partial() {
				return refused("the source cannot leave this chat")
			}
			jid, err := target.groupJID()
			if err != nil {
				return err
			}
			return sourceRefusal(target.capture.inner.LeaveGroup(ctx, jid))
		})
	outcome, err := actionOutcome(err)
	return leaveChatResponse{Outcome: outcome}, err
}
