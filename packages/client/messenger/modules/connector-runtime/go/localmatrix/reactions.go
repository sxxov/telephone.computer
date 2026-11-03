package localmatrix

import (
	"context"
	"errors"

	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

// Reactions (M14). The bridge keeps each reaction in its own `reaction` table
// once the Matrix side takes the event, so the local adapter's part is to take
// it: it persists nothing of its own, answers the event id the bridge will
// store, and hints the chat so the app reads the reactions again. Content never
// reaches a log.

// isReactionEvent is whether a send is a reaction, or the redaction that takes
// one back (bridgev2 hands the redacted reaction in ReactionMeta).
func isReactionEvent(eventType event.Type, extra *bridgev2.MatrixSendExtra) bool {
	return eventType == event.EventReaction || (eventType == event.EventRedaction && extra.ReactionMeta != nil)
}

// sendReaction takes one reaction, or one reaction's redaction, for a room of
// a linked account.
func (intent *Intent) sendReaction(ctx context.Context, roomID id.RoomID, eventType event.Type, content *event.Content, extra *bridgev2.MatrixSendExtra) (*mautrix.RespSendEvent, error) {
	meta := extra.ReactionMeta
	if meta == nil || meta.Room.Receiver == "" || roomID != intent.connector.GenerateDeterministicRoomID(meta.Room) {
		return nil, errors.New("source reaction room is not bound to its linked account")
	}
	eventID := meta.MXID
	if eventType == event.EventReaction {
		if _, ok := content.Parsed.(*event.ReactionEventContent); !ok {
			return nil, errors.New("source reaction content is not normalized")
		}
		eventID = intent.connector.GenerateReactionEventID(roomID, &database.Message{ID: meta.MessageID, PartID: meta.MessagePartID}, meta.SenderID, meta.EmojiID)
	} else if redaction, ok := content.Parsed.(*event.RedactionEventContent); !ok || redaction.Redacts != meta.MXID || meta.MXID == "" {
		return nil, errors.New("source reaction redaction does not name its reaction")
	}
	if err := intent.connector.notifyRoom(ctx, roomID); err != nil {
		return nil, err
	}
	if eventType == event.EventReaction && !intent.fromAccount(bridgev2.GetRemoteEventFromContext(ctx)) {
		intent.connector.delivered.reactions.Add(1)
	}
	return &mautrix.RespSendEvent{EventID: eventID}, nil
}

// ReadMessageTarget finds the bridge's row for one message part of a chat, the
// message a reaction names, whatever its edits. A message the source removed
// on this phone, or one that has no row, is nil. Without a part the message
// must have exactly one.
func (store *Store) ReadMessageTarget(ctx context.Context, bridgeDB *database.Database, network, account, portal, messageID string, part *string) (*database.Message, error) {
	if !validHistoryScope(network, account, portal) || !validSendID(messageID) || bridgeDB == nil || bridgeDB.RawDB != store.db || bridgeDB.BridgeID != BridgeID(network) {
		return nil, errors.New("invalid message scope")
	}
	selected := ""
	if part != nil {
		selected = *part
	} else {
		rows, err := store.db.QueryContext(ctx, `SELECT DISTINCT part_id FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? LIMIT 2`,
			network, account, portal, account, messageID)
		if err != nil {
			return nil, err
		}
		var parts []string
		for rows.Next() {
			var found string
			if err := rows.Scan(&found); err != nil {
				_ = rows.Close()
				return nil, err
			}
			parts = append(parts, found)
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			return nil, err
		}
		if len(parts) != 1 {
			return nil, nil
		}
		selected = parts[0]
	}
	var removed bool
	err := store.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM local_message_removal WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?)`,
		network, account, portal, account, messageID).Scan(&removed)
	if err != nil || removed {
		return nil, err
	}
	target, err := bridgeDB.Message.GetPartByID(ctx, networkid.UserLoginID(account), networkid.MessageID(messageID), networkid.PartID(selected))
	if err != nil {
		return nil, err
	}
	if target == nil || target.Room != (networkid.PortalKey{ID: networkid.PortalID(portal), Receiver: networkid.UserLoginID(account)}) {
		return nil, nil
	}
	return target, nil
}

// NotifyChat hints the app that one chat's read model changed, with no
// sequence: reactions, receipts and stars change what a chat shows without a
// new message.
func (store *Store) NotifyChat(network, accountID, portalID string) {
	store.notifyChange(LocalChange{ChatKey: ChatKey(network, accountID, portalID)})
}
