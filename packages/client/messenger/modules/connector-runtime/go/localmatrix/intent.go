package localmatrix

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

type Intent struct {
	connector *Connector
	mxid      id.UserID
}

var _ bridgev2.MatrixAPI = (*Intent)(nil)

func (intent *Intent) GetMXID() id.UserID {
	return intent.mxid
}

func (intent *Intent) IsDoublePuppet() bool {
	return intent.mxid == intent.connector.ownerID
}

// fromAccount is whether the bridge sends a remote event as the account's own:
// as the account (the double puppet), or as the account's ghost when it cannot.
func (intent *Intent) fromAccount(remote bridgev2.RemoteEvent) bool {
	return intent.IsDoublePuppet() || (remote != nil && remote.GetSender().IsFromMe)
}

func (intent *Intent) SendMessage(ctx context.Context, roomID id.RoomID, eventType event.Type, content *event.Content, extra *bridgev2.MatrixSendExtra) (*mautrix.RespSendEvent, error) {
	if content != nil && extra != nil && isReactionEvent(eventType, extra) {
		return intent.sendReaction(ctx, roomID, eventType, content, extra)
	}
	if content == nil || extra == nil || extra.MessageMeta == nil {
		return nil, fmt.Errorf("local conversation cannot persist event type %s without source metadata", eventType.Type)
	}
	meta := extra.MessageMeta
	if meta.Room.Receiver == "" || roomID != intent.connector.GenerateDeterministicRoomID(meta.Room) {
		return nil, errors.New("source event room is not bound to its linked account")
	}
	if eventType == event.EventRedaction {
		remote, ok := bridgev2.GetRemoteEventFromContext(ctx).(*simplevent.MessageRemove)
		redaction, normalized := content.Parsed.(*event.RedactionEventContent)
		if intent.connector.network != "whatsapp" || !ok || remote == nil || !remote.OnlyForMe ||
			remote.GetType() != bridgev2.RemoteEventMessageRemove || remote.GetPortalKey() != meta.Room ||
			remote.GetTargetMessage() != meta.ID || !normalized || redaction == nil ||
			meta.MXID == "" || redaction.Redacts != meta.MXID {
			return nil, errors.New("redaction lacks scoped account-local removal evidence")
		}
		eventID, err := intent.connector.store.SaveRemoval(ctx, InboundRemoval{
			Network: intent.connector.network, AccountID: string(meta.Room.Receiver),
			PortalID: string(meta.Room.ID), ReceiverID: string(meta.Room.Receiver),
			MessageID: string(meta.ID), PartID: string(meta.PartID), MappedEventID: string(meta.MXID),
		})
		if err != nil {
			return nil, err
		}
		return &mautrix.RespSendEvent{EventID: id.EventID(eventID)}, nil
	}
	// A sticker is a message whose attachment is the sticker (direct media).
	if eventType != event.EventMessage && eventType != event.EventSticker {
		return nil, errors.New("local conversation event type is unsupported")
	}
	message, ok := content.Parsed.(*event.MessageEventContent)
	if !ok {
		return nil, errors.New("source message content is not normalized")
	}
	text := message.Body
	if message.NewContent != nil {
		text = message.NewContent.Body
	}
	var replyTo string
	var replyToPart *string
	if meta.ReplyTo.MessageID != "" {
		replyTo = string(meta.ReplyTo.MessageID)
		if meta.ReplyTo.PartID != nil {
			part := string(*meta.ReplyTo.PartID)
			replyToPart = &part
		}
	} else if meta.ReplyTo.PartID != nil {
		return nil, errors.New("source reply part lacks a message ID")
	}
	local := InboundMessage{
		Network: intent.connector.network, AccountID: string(meta.Room.Receiver),
		PortalID: string(meta.Room.ID), ReceiverID: string(meta.Room.Receiver),
		MessageID: string(meta.ID), PartID: string(meta.PartID), RevisionID: "0",
		SenderID: string(meta.SenderID), SourceTime: meta.Timestamp,
		Text: text, ReplyToID: replyTo, ReplyToPartID: replyToPart,
	}
	remote := bridgev2.GetRemoteEventFromContext(ctx)
	// The bridge sends the account's own message, from this phone or another device, as the account (the double
	// puppet), or as the account's ghost when it cannot. The source names the account in more than one way (a phone
	// number, a hidden id), so the message is saved with the account as its sender: "mine" is one id everywhere (C150).
	if intent.fromAccount(remote) {
		local.SenderID = local.AccountID
	}
	local.OriginalMessageAt = sourceOriginalMessageAt(remote, intent.connector.network, meta)
	local.ownSendProof = qualifiedOwnSendProof(remote, intent.connector.network, meta, local.OriginalMessageAt)
	if message.NewContent != nil && (remote == nil || remote.GetType() != bridgev2.RemoteEventEdit) {
		return nil, errors.New("source edit lacks scoped remote evidence")
	}
	if remote != nil && remote.GetType() == bridgev2.RemoteEventEdit {
		evidence, err := sourceEditEvidence(remote, intent.connector.network, string(meta.ID))
		if err != nil {
			return nil, fmt.Errorf("verify source edit evidence: %w", err)
		}
		if evidence == nil {
			return nil, errors.New("source edit has no verified evidence")
		}
		local.SourceEvidence = evidence
		local.RevisionID = evidence.Family + ":" + evidence.Token
	}
	if message.URL != "" {
		if _, err := intent.connector.ParseContentURI(ctx, message.URL); err != nil {
			return nil, fmt.Errorf("source message has an unverified media handle: %w", err)
		}
		local.MediaHandle = string(message.URL)
	} else if message.File != nil {
		if _, err := intent.connector.ParseContentURI(ctx, message.File.URL); err != nil {
			return nil, fmt.Errorf("source message has an unverified encrypted media handle: %w", err)
		}
		local.MediaHandle = string(message.File.URL)
	}
	if local.MediaHandle != "" {
		local.MediaKind = mediaKind(eventType, message)
		local.MediaName = boundName(message.FileName, MaxMediaNameUnits)
		if info := message.Info; info != nil {
			local.MediaSize, local.MediaDurationMs = int64(max(info.Size, 0)), int64(max(info.Duration, 0))
		}
	}
	eventID, err := intent.connector.store.SaveInbound(ctx, local)
	if err != nil {
		return nil, err
	}
	// The bridge stores a notice for a message WhatsApp could not decrypt only when it would show one.
	if _, notice := remote.(*wa.WAUndecryptableMessage); notice && !intent.fromAccount(remote) {
		intent.connector.delivered.undecryptable.Add(1)
	}
	return &mautrix.RespSendEvent{EventID: id.EventID(eventID)}, nil
}

// mediaKind names what an attachment is, from the event the source's
// converter built for it: a sticker, or a message's media type, with voice
// notes apart from other audio.
func mediaKind(eventType event.Type, message *event.MessageEventContent) string {
	switch {
	case eventType == event.EventSticker:
		return "sticker"
	case message.MsgType == event.MsgImage:
		return "image"
	case message.MsgType == event.MsgVideo:
		return "video"
	case message.MsgType == event.MsgAudio && message.MSC3245Voice != nil:
		return "voice"
	case message.MsgType == event.MsgAudio:
		return "audio"
	}
	return "file"
}

func (intent *Intent) SendState(ctx context.Context, roomID id.RoomID, eventType event.Type, stateKey string, content *event.Content, ts time.Time) (*mautrix.RespSendEvent, error) {
	if content == nil || roomID == "" {
		return nil, errors.New("invalid local room state")
	}
	raw, err := json.Marshal(content)
	if err != nil {
		return nil, fmt.Errorf("encode local room state: %w", err)
	}
	if len(raw) > 65_536 {
		return nil, errors.New("local room state exceeds bound")
	}
	eventID := id.EventID("$" + deterministicID(string(roomID), eventType.Type, stateKey, string(raw), ts.UTC().Format(time.RFC3339Nano)) + ":" + ServerName)
	_, err = intent.connector.store.db.ExecContext(ctx, `
		INSERT INTO local_room_state(room_id, event_type, state_key, event_id, content, source_time)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(room_id, event_type, state_key) DO UPDATE SET
			event_id=excluded.event_id, content=excluded.content, source_time=excluded.source_time
	`, roomID, eventType.Type, stateKey, eventID, string(raw), ts.UTC().Format(time.RFC3339Nano))
	if err != nil {
		return nil, fmt.Errorf("persist local room state: %w", err)
	}
	// The read model takes a chat's own avatar from this state, which the
	// bridge sends before it saves the portal, so the hinted read sees it.
	if eventType == event.StateRoomAvatar && stateKey == "" {
		if err := intent.connector.notifyRoom(ctx, roomID); err != nil {
			return nil, err
		}
	}
	return &mautrix.RespSendEvent{EventID: eventID}, nil
}

func (intent *Intent) MarkRead(ctx context.Context, roomID id.RoomID, eventID id.EventID, ts time.Time) error {
	// Another person's read receipt is theirs: it does not move the account's own read position.
	if !intent.IsDoublePuppet() {
		if err := intent.connector.recordRead(ctx, roomID, intent.mxid, eventID, ts); err != nil {
			return err
		}
		intent.connector.delivered.receipts.Add(1)
		return nil
	}
	result, err := intent.connector.store.db.ExecContext(ctx, `UPDATE local_room SET read_event_id=?, unread=0 WHERE room_id=?`, eventID, roomID)
	if err != nil {
		return err
	}
	changed, err := result.RowsAffected()
	if err != nil || changed != 1 {
		return errors.New("unknown local room for read state")
	}
	// The unread count in the chats list reads this position: a read made on the phone (a read-self receipt) must
	// reach it as it happens (C150).
	if err := intent.connector.notifyRoom(ctx, roomID); err != nil {
		return err
	}
	intent.connector.delivered.readsElsewhere.Add(1)
	return nil
}

func (intent *Intent) MarkUnread(ctx context.Context, roomID id.RoomID, unread bool) error {
	result, err := intent.connector.store.db.ExecContext(ctx, `UPDATE local_room SET unread=? WHERE room_id=?`, unread, roomID)
	if err != nil {
		return err
	}
	changed, err := result.RowsAffected()
	if err != nil || changed != 1 {
		return errors.New("unknown local room for unread state")
	}
	return intent.connector.notifyRoom(ctx, roomID)
}

func (intent *Intent) MarkTyping(ctx context.Context, roomID id.RoomID, typingType bridgev2.TypingType, timeout time.Duration) error {
	return errors.New("source typing has no bounded local delivery contract")
}

// DownloadMedia serves the file a send holds under a one-time handle
// (HoldOutgoing); no other media is downloaded through the bridge bot.
func (intent *Intent) DownloadMedia(ctx context.Context, uri id.ContentURIString, file *event.EncryptedFileInfo) ([]byte, error) {
	if data, ok := intent.connector.heldOutgoing(uri); ok && file == nil {
		return data, nil
	}
	return nil, errors.New("local media download requires a verified protected file")
}

func (intent *Intent) DownloadMediaToFile(ctx context.Context, uri id.ContentURIString, file *event.EncryptedFileInfo, writable bool, callback func(*os.File) error) error {
	return errors.New("local media download requires a verified protected file")
}

func (intent *Intent) UploadMedia(ctx context.Context, roomID id.RoomID, data []byte, fileName, mimeType string) (id.ContentURIString, *event.EncryptedFileInfo, error) {
	// bridgev2 reuploads an avatar with no room (Avatar.Reupload); a message
	// attachment names its room, and a source serves those through direct
	// media.
	if roomID == "" && intent.connector.avatarDir != "" {
		uri, err := intent.connector.keepAvatar(ctx, data)
		return uri, nil, err
	}
	return "", nil, errors.New("local media upload requires a verified protected file")
}

func (intent *Intent) UploadMediaStream(ctx context.Context, roomID id.RoomID, size int64, requireFile bool, cb bridgev2.FileStreamCallback) (id.ContentURIString, *event.EncryptedFileInfo, error) {
	return "", nil, errors.New("local media stream requires a verified protected file")
}

func (intent *Intent) SetDisplayName(ctx context.Context, name string) error {
	if len(name) > 512 {
		return errors.New("local display name exceeds bound")
	}
	_, err := intent.connector.store.db.ExecContext(ctx, `
		INSERT INTO local_profile(user_id, display_name) VALUES (?, ?)
		ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name
	`, intent.mxid, name)
	if err != nil {
		return err
	}
	return intent.connector.notifyDirectChatsWith(ctx, intent.mxid)
}

func (intent *Intent) SetAvatarURL(ctx context.Context, avatarURL id.ContentURIString) error {
	if avatarURL != "" {
		if _, err := intent.connector.ParseContentURI(ctx, avatarURL); err != nil {
			return err
		}
	}
	_, err := intent.connector.store.db.ExecContext(ctx, `
		INSERT INTO local_profile(user_id, avatar_uri) VALUES (?, ?)
		ON CONFLICT(user_id) DO UPDATE SET avatar_uri=excluded.avatar_uri
	`, intent.mxid, avatarURL)
	if err != nil {
		return err
	}
	// A direct chat shows the other person's avatar (readmodel.chatName).
	return intent.connector.notifyDirectChatsWith(ctx, intent.mxid)
}

// SetExtraProfileMeta has nothing to publish: the bridge's ghost row already
// holds the contact info (see GetCapabilities). New contact info, such as a
// number learned for a hidden person, can retitle their direct chats.
func (intent *Intent) SetExtraProfileMeta(ctx context.Context, data any) error {
	return intent.connector.notifyDirectChatsWith(ctx, intent.mxid)
}

func (intent *Intent) SetProfile(ctx context.Context, data any) error {
	return errors.New("arbitrary profile replacement is unavailable in the local adapter")
}

func (intent *Intent) CreateRoom(ctx context.Context, req *mautrix.ReqCreateRoom) (id.RoomID, error) {
	if req == nil || !strings.HasPrefix(string(req.BeeperLocalRoomID), "!") || !strings.HasSuffix(string(req.BeeperLocalRoomID), ":"+ServerName) {
		return "", errors.New("local room ID is absent or foreign")
	}
	roomID := req.BeeperLocalRoomID
	txn, err := intent.connector.store.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer txn.Rollback()
	_, err = txn.ExecContext(ctx, `INSERT INTO local_room(room_id, name, topic, is_direct) VALUES (?, ?, ?, ?)`, roomID, req.Name, req.Topic, req.IsDirect)
	if err != nil {
		return "", fmt.Errorf("persist local room: %w", err)
	}
	_, err = txn.ExecContext(ctx, `INSERT INTO local_room_member(room_id, user_id, membership) VALUES (?, ?, 'join')`, roomID, intent.mxid)
	if err != nil {
		return "", err
	}
	for _, userID := range req.Invite {
		_, err = txn.ExecContext(ctx, `
			INSERT INTO local_room_member(room_id, user_id, membership) VALUES (?, ?, 'invite')
			ON CONFLICT(room_id, user_id) DO UPDATE SET membership='invite'
		`, roomID, userID)
		if err != nil {
			return "", err
		}
	}
	for _, state := range req.InitialState {
		if state == nil || state.Type.Type == "" {
			return "", errors.New("invalid initial room state")
		}
		stateKey := ""
		if state.StateKey != nil {
			stateKey = *state.StateKey
		}
		// The pointer marshals the event content itself (event.Content's
		// MarshalJSON), as SendState stores it, not the Go struct.
		raw, err := json.Marshal(&state.Content)
		if err != nil || len(raw) > 65_536 {
			return "", errors.New("invalid or oversized initial room state")
		}
		_, err = txn.ExecContext(ctx, `
			INSERT INTO local_room_state(room_id, event_type, state_key, event_id, content, source_time)
			VALUES (?, ?, ?, ?, ?, ?)
		`, roomID, state.Type.Type, stateKey,
			"$"+deterministicID(string(roomID), state.Type.Type, stateKey, string(raw))+":"+ServerName,
			string(raw), time.Now().UTC().Format(time.RFC3339Nano))
		if err != nil {
			return "", err
		}
	}
	if req.PowerLevelOverride != nil {
		raw, err := json.Marshal(req.PowerLevelOverride)
		if err != nil {
			return "", err
		}
		_, err = txn.ExecContext(ctx, `
			INSERT INTO local_room_state(room_id, event_type, state_key, event_id, content, source_time)
			VALUES (?, ?, '', ?, ?, ?)
		`, roomID, event.StatePowerLevels.Type,
			"$"+deterministicID(string(roomID), event.StatePowerLevels.Type, string(raw))+":"+ServerName,
			string(raw), time.Now().UTC().Format(time.RFC3339Nano))
		if err != nil {
			return "", err
		}
	}
	if err := txn.Commit(); err != nil {
		return "", err
	}
	return roomID, nil
}

func (intent *Intent) DeleteRoom(ctx context.Context, roomID id.RoomID, puppetsOnly bool) error {
	return errors.New("local room deletion requires source-linked erasure semantics")
}

func (intent *Intent) EnsureJoined(ctx context.Context, roomID id.RoomID, params ...bridgev2.EnsureJoinedParams) error {
	_, err := intent.connector.store.db.ExecContext(ctx, `
		INSERT INTO local_room_member(room_id, user_id, membership) VALUES (?, ?, 'join')
		ON CONFLICT(room_id, user_id) DO UPDATE SET membership='join'
	`, roomID, intent.mxid)
	return err
}

func (intent *Intent) EnsureInvited(ctx context.Context, roomID id.RoomID, userID id.UserID) error {
	_, err := intent.connector.store.db.ExecContext(ctx, `
		INSERT INTO local_room_member(room_id, user_id, membership) VALUES (?, ?, 'invite')
		ON CONFLICT(room_id, user_id) DO UPDATE SET membership='invite'
	`, roomID, userID)
	return err
}

func (intent *Intent) TagRoom(ctx context.Context, roomID id.RoomID, tag event.RoomTag, isTagged bool) error {
	if isTagged {
		_, err := intent.connector.store.db.ExecContext(ctx, `INSERT OR IGNORE INTO local_room_tag(room_id, tag) VALUES (?, ?)`, roomID, tag)
		return err
	}
	_, err := intent.connector.store.db.ExecContext(ctx, `DELETE FROM local_room_tag WHERE room_id=? AND tag=?`, roomID, tag)
	return err
}

func (intent *Intent) MuteRoom(ctx context.Context, roomID id.RoomID, until time.Time) error {
	result, err := intent.connector.store.db.ExecContext(ctx, `UPDATE local_room SET mute_until=? WHERE room_id=?`, until.UTC().Format(time.RFC3339Nano), roomID)
	if err != nil {
		return err
	}
	changed, err := result.RowsAffected()
	if err != nil || changed != 1 {
		return errors.New("unknown local room for mute state")
	}
	return nil
}

func (intent *Intent) GetEvent(ctx context.Context, roomID id.RoomID, eventID id.EventID) (*event.Event, error) {
	var sourceTime, text, portalID, receiverID string
	err := intent.connector.store.db.QueryRowContext(ctx, `
		SELECT portal_id, receiver_id, source_time, text FROM local_event WHERE event_id=? AND network=?
	`, eventID, intent.connector.network).Scan(&portalID, &receiverID, &sourceTime, &text)
	if err == nil {
		if roomID != id.RoomID("!"+deterministicID(intent.connector.network, portalID, receiverID)+":"+ServerName) {
			return nil, errors.New("local event belongs to another room")
		}
		when, err := time.Parse(time.RFC3339Nano, sourceTime)
		if err != nil {
			return nil, err
		}
		return &event.Event{ID: eventID, RoomID: roomID, Type: event.EventMessage,
			Timestamp: when.UnixMilli(), Content: event.Content{Parsed: &event.MessageEventContent{Body: text}}}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	var eventType, stateKey, raw string
	err = intent.connector.store.db.QueryRowContext(ctx, `
		SELECT event_type, state_key, content, source_time FROM local_room_state WHERE room_id=? AND event_id=?
	`, roomID, eventID).Scan(&eventType, &stateKey, &raw, &sourceTime)
	if err != nil {
		return nil, err
	}
	var content event.Content
	if err := json.Unmarshal([]byte(raw), &content); err != nil {
		return nil, err
	}
	when, err := time.Parse(time.RFC3339Nano, sourceTime)
	if err != nil {
		return nil, err
	}
	return &event.Event{ID: eventID, RoomID: roomID, Type: event.Type{Type: eventType, Class: event.StateEventType},
		StateKey: &stateKey, Timestamp: when.UnixMilli(), Content: content}, nil
}

func (connector *Connector) getPowerLevels(ctx context.Context, roomID id.RoomID) (*event.PowerLevelsEventContent, error) {
	var raw string
	err := connector.store.db.QueryRowContext(ctx, `
		SELECT content FROM local_room_state WHERE room_id=? AND event_type=? AND state_key=''
	`, roomID, event.StatePowerLevels.Type).Scan(&raw)
	if err != nil {
		return nil, err
	}
	var levels event.PowerLevelsEventContent
	if err := json.Unmarshal([]byte(raw), &levels); err != nil {
		return nil, err
	}
	return &levels, nil
}
