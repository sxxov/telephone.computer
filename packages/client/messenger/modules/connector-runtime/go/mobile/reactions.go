package mobile

import (
	"context"
	"slices"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	"telephone.computer/connector-runtime/localmatrix"
)

// Reacting to a message (M14). The reaction goes through the connector's own
// reaction handlers (bridgev2.ReactionHandlingNetworkAPI), which build the
// source's message from the target and the emoji as they do for a Matrix
// client, so WhatsApp's message key and Messenger's and Instagram's own sending
// are the ones that run. Reactions live in the bridge's `reaction` table: what
// a source tells us arrives through the local adapter (localmatrix/reactions.go),
// and the account's own reaction, which the source does not echo to this
// device, is written here once the source took it.

// allowedReaction is whether the chat takes an emoji: any when its room
// features list none.
func allowedReaction(features *event.RoomFeatures, emoji string) bool {
	return len(features.AllowedReactions) == 0 || slices.Contains(features.AllowedReactions, emoji)
}

// ownReactions are the account's own reactions to one message part.
func (runtime *Runtime) ownReactions(ctx context.Context, target actionTarget, message *database.Message) ([]*database.Reaction, error) {
	all, err := runtime.bridge.DB.Reaction.GetAllToMessagePart(ctx, target.portal.Receiver, message.ID, message.PartID)
	if err != nil {
		return nil, err
	}
	var own []*database.Reaction
	for _, reaction := range all {
		if reaction.SenderMXID == localmatrix.OwnerID {
			own = append(own, reaction)
		}
	}
	return own, nil
}

// reactionBase is what every reaction handler is given of the event and room.
func (runtime *Runtime) reactionBase(target actionTarget, eventType event.Type) bridgev2.MatrixEventBase[*event.ReactionEventContent] {
	return bridgev2.MatrixEventBase[*event.ReactionEventContent]{
		Event: &event.Event{ID: id.EventID("$reaction:" + localmatrix.ServerName), RoomID: target.portal.MXID,
			Sender: localmatrix.OwnerID, Type: eventType, Timestamp: time.Now().UnixMilli()},
		Portal: &bridgev2.Portal{Bridge: runtime.bridge, Portal: target.portal},
	}
}

// putReaction sends the emoji as the account's reaction to the message,
// replacing the account's earlier one, and keeps it in the bridge's table.
func (runtime *Runtime) putReaction(ctx context.Context, handler bridgev2.ReactionHandlingNetworkAPI, target actionTarget, message *database.Message, emoji string, own []*database.Reaction) error {
	content := &event.ReactionEventContent{RelatesTo: event.RelatesTo{Type: event.RelAnnotation, EventID: message.MXID, Key: emoji}}
	base := runtime.reactionBase(target, event.EventReaction)
	base.Content = content
	base.Event.Content = event.Content{Parsed: content}
	reaction := &bridgev2.MatrixReaction{MatrixEventBase: base, TargetMessage: message}
	pre, err := handler.PreHandleMatrixReaction(ctx, reaction)
	if err != nil {
		return err
	}
	reaction.PreHandleResp = &pre
	for _, earlier := range own {
		if earlier.EmojiID == pre.EmojiID && (pre.EmojiID != "" || earlier.Emoji == pre.Emoji) {
			return nil // The source already holds this reaction.
		}
	}
	saved, err := handler.HandleMatrixReaction(ctx, reaction)
	if err != nil {
		return err
	}
	// A reaction row names its sender's ghost (a foreign key); the account's own
	// ghost is made on first use.
	if _, err := runtime.bridge.GetGhostByID(ctx, pre.SenderID); err != nil {
		return err
	}
	row := &database.Reaction{
		Room: target.portal.PortalKey, MessageID: message.ID, MessagePartID: message.PartID, SenderID: pre.SenderID,
		SenderMXID: localmatrix.OwnerID, EmojiID: pre.EmojiID, Timestamp: time.Now(),
		MXID: runtime.bridge.Matrix.GenerateReactionEventID(target.portal.MXID, message, pre.SenderID, pre.EmojiID),
	}
	if pre.EmojiID == "" {
		row.Emoji = pre.Emoji
	}
	if saved != nil {
		row.Metadata = saved.Metadata
	}
	// One reaction per person: the source replaced the earlier one.
	for _, earlier := range own {
		if err := runtime.bridge.DB.Reaction.Delete(ctx, earlier); err != nil {
			return err
		}
	}
	return runtime.bridge.DB.Reaction.Upsert(ctx, row)
}

// takeBackReaction has the source drop the account's reaction and removes it
// from the bridge's table.
func (runtime *Runtime) takeBackReaction(ctx context.Context, handler bridgev2.ReactionHandlingNetworkAPI, target actionTarget, own []*database.Reaction) error {
	if len(own) == 0 {
		return refused("there is no reaction of the account to take back")
	}
	for _, earlier := range own {
		redaction := &event.RedactionEventContent{Redacts: earlier.MXID}
		base := runtime.reactionBase(target, event.EventRedaction)
		remove := &bridgev2.MatrixReactionRemove{
			MatrixEventBase: bridgev2.MatrixEventBase[*event.RedactionEventContent]{Event: base.Event, Content: redaction, Portal: base.Portal},
			TargetReaction:  earlier,
		}
		remove.Event.Content = event.Content{Parsed: redaction}
		if err := handler.HandleMatrixReactionRemove(ctx, remove); err != nil {
			return err
		}
		if err := runtime.bridge.DB.Reaction.Delete(ctx, earlier); err != nil {
			return err
		}
	}
	return nil
}

// react runs one reaction or its taking back on a message of the chat.
func (runtime *Runtime) react(ctx context.Context, target actionTarget, chat chatRef, request reactToMessageRequest) error {
	if !target.features.Reaction.Partial() {
		return refused("the chat takes no reactions")
	}
	if request.Emoji != nil && !allowedReaction(target.features, *request.Emoji) {
		return refused("the chat does not take this emoji")
	}
	handler, ok := target.login.Client.(bridgev2.ReactionHandlingNetworkAPI)
	if !ok {
		return refused("the source takes no reactions")
	}
	message, err := runtime.store.ReadMessageTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, request.MessageID, request.PartID)
	if err != nil {
		return err
	}
	if message == nil {
		return refused("the message is not on this phone or was removed")
	}
	own, err := runtime.ownReactions(ctx, target, message)
	if err != nil {
		return err
	}
	if request.Emoji == nil {
		err = runtime.takeBackReaction(ctx, handler, target, own)
	} else {
		err = runtime.putReaction(ctx, handler, target, message, *request.Emoji, own)
	}
	if err == nil {
		runtime.store.NotifyChat(chat.Network, chat.AccountID, chat.ConversationID)
	}
	return err
}

// nativeReactToMessage reacts to a message with an emoji, or takes the
// account's reaction back (emoji null).
func (runtime *Runtime) nativeReactToMessage(request reactToMessageRequest) (reactToMessageResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	err := runtime.runSourceAction(request.ConnectionID, request.Generation, chat, "react", true,
		func(ctx context.Context, target actionTarget) error { return runtime.react(ctx, target, chat, request) })
	outcome, err := actionOutcome(err)
	return reactToMessageResponse{Outcome: outcome}, err
}
