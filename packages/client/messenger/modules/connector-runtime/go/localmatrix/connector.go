package localmatrix

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"

	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

type Connector struct {
	store   *Store
	bridge  *bridgev2.Bridge
	ownerID id.UserID
	network string
	active  atomic.Bool
	// avatarDir and avatarMaxBytes are set once, before the bridge starts
	// (KeepAvatarsIn); an empty avatarDir keeps no avatar.
	avatarDir      string
	avatarMaxBytes int64
	// avatarMu orders keeping a picture against sweeping the unused ones.
	avatarMu sync.Mutex
	outgoing outgoingFiles
	// statusObserver is set once, before the bridge starts (ObserveBridgeStatus).
	statusObserver func(BridgeStatus)
}

// BridgeStatus is one connection state a source reported for a linked
// account, with the source's error code when it gave one (for example
// "fb-checkpoint-required"). It carries no content, so an observer may log it.
type BridgeStatus struct {
	AccountID string
	State     status.BridgeStateEvent
	Error     string
}

// ObserveBridgeStatus has the connector tell observer about each connection
// state the bridge records, after it is stored (M9: a push pass waits for a
// source that has no catch-up signal of its own). Call it once, before the
// bridge starts; the observer runs on the bridge's state goroutine, so it
// must not block.
func (connector *Connector) ObserveBridgeStatus(observer func(BridgeStatus)) {
	connector.statusObserver = observer
}

var _ bridgev2.MatrixConnector = (*Connector)(nil)

func NewConnector(store *Store, network string) (*Connector, error) {
	if store == nil || (network != "whatsapp" && network != "instagram" && network != "facebook_messenger") {
		return nil, errors.New("invalid local connector configuration")
	}
	return &Connector{store: store, network: network, ownerID: OwnerID}, nil
}

func (connector *Connector) Init(bridge *bridgev2.Bridge) {
	connector.bridge = bridge
}

func (connector *Connector) Start(ctx context.Context) error {
	if connector.bridge == nil {
		return errors.New("local connector has no bridge")
	}
	if err := connector.store.db.PingContext(ctx); err != nil {
		return fmt.Errorf("local connector store unavailable: %w", err)
	}
	if err := connector.indexDirectChatPeers(ctx); err != nil {
		return err
	}
	connector.active.Store(true)
	return nil
}

func (connector *Connector) PreStop() {
	connector.active.Store(false)
}

func (connector *Connector) Stop() {
	connector.active.Store(false)
}

// GetCapabilities claims extra profile metadata so that the bridge keeps each
// source user's contact info (identifiers such as tel:+15550100002) in its
// ghost row; without it bridgev2 drops them. The ghost row is the only copy:
// SetExtraProfileMeta publishes nothing further.
func (connector *Connector) GetCapabilities() *bridgev2.MatrixCapabilities {
	return &bridgev2.MatrixCapabilities{ExtraProfileMeta: true}
}

func (connector *Connector) ParseGhostMXID(userID id.UserID) (networkid.UserID, bool) {
	value := string(userID)
	const prefix = "@ghost_"
	const suffix = ":" + ServerName
	if !strings.HasPrefix(value, prefix) || !strings.HasSuffix(value, suffix) {
		return "", false
	}
	encoded := strings.TrimSuffix(strings.TrimPrefix(value, prefix), suffix)
	decoded, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil || len(decoded) == 0 {
		return "", false
	}
	return networkid.UserID(decoded), true
}

func (connector *Connector) FormatGhostMXID(userID networkid.UserID) id.UserID {
	return GhostMXID(userID)
}

func (connector *Connector) GhostIntent(userID networkid.UserID) bridgev2.MatrixAPI {
	return &Intent{connector: connector, mxid: connector.FormatGhostMXID(userID)}
}

func (connector *Connector) NewUserIntent(ctx context.Context, userID id.UserID, accessToken string) (bridgev2.MatrixAPI, string, error) {
	if userID != connector.ownerID || accessToken != "" || !connector.active.Load() {
		return nil, "", errors.New("unverified local owner intent")
	}
	if err := connector.store.db.PingContext(ctx); err != nil {
		return nil, "", err
	}
	return &Intent{connector: connector, mxid: connector.ownerID}, "", nil
}

func (connector *Connector) BotIntent() bridgev2.MatrixAPI {
	return &Intent{connector: connector, mxid: botID}
}

func (connector *Connector) SendBridgeStatus(ctx context.Context, state *status.BridgeState) error {
	if state == nil {
		return errors.New("nil bridge status")
	}
	_, err := connector.store.db.ExecContext(ctx, `
		INSERT INTO local_status(kind, reference_id, state, error_code) VALUES ('bridge', ?, ?, ?)
	`, state.RemoteID, state.StateEvent, state.Error)
	if err == nil && connector.statusObserver != nil {
		connector.statusObserver(BridgeStatus{AccountID: string(state.RemoteID), State: state.StateEvent, Error: string(state.Error)})
	}
	return err
}

func (connector *Connector) SendMessageStatus(ctx context.Context, messageStatus *bridgev2.MessageStatus, evt *bridgev2.MessageStatusEventInfo) {
	if messageStatus == nil || evt == nil {
		connector.active.Store(false)
		return
	}
	_, err := connector.store.db.ExecContext(ctx, `
		INSERT INTO local_status(kind, reference_id, state, error_code) VALUES ('message', ?, ?, ?)
	`, evt.TransactionID, messageStatus.Status, messageStatus.ErrorReason)
	if err != nil {
		connector.active.Store(false)
	}
}

func (connector *Connector) GenerateContentURI(ctx context.Context, mediaID networkid.MediaID) (id.ContentURIString, error) {
	if len(mediaID) == 0 {
		return "", errors.New("empty source media ID")
	}
	random := make([]byte, 24)
	if _, err := rand.Read(random); err != nil {
		return "", err
	}
	handle := hex.EncodeToString(random)
	// The same source media keeps the handle minted first: a message the
	// bridge converts again saves the same row (SaveInbound refuses a replay
	// whose handle differs), and an unchanged avatar keeps its handle.
	_, err := connector.store.db.ExecContext(ctx, `INSERT INTO local_media(handle, media_id)
		SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM local_media WHERE media_id = ?)`, handle, []byte(mediaID), []byte(mediaID))
	if err != nil {
		return "", err
	}
	err = connector.store.db.QueryRowContext(ctx, `SELECT handle FROM local_media WHERE media_id = ? ORDER BY rowid LIMIT 1`,
		[]byte(mediaID)).Scan(&handle)
	if err != nil {
		return "", fmt.Errorf("read local media handle: %w", err)
	}
	return id.ContentURIString("mxc://" + ServerName + "/" + handle), nil
}

func (connector *Connector) ParseContentURI(ctx context.Context, contentURI id.ContentURIString) (networkid.MediaID, error) {
	handle := strings.TrimPrefix(string(contentURI), "mxc://"+ServerName+"/")
	if len(handle) != 48 || handle == string(contentURI) {
		return nil, errors.New("foreign or malformed local media handle")
	}
	var mediaID []byte
	err := connector.store.db.QueryRowContext(ctx, `SELECT media_id FROM local_media WHERE handle=?`, handle).Scan(&mediaID)
	if err != nil || len(mediaID) == 0 {
		return nil, errors.New("unknown local media handle")
	}
	return networkid.MediaID(mediaID), nil
}

func (connector *Connector) GetPowerLevels(ctx context.Context, roomID id.RoomID) (*event.PowerLevelsEventContent, error) {
	return connector.getPowerLevels(ctx, roomID)
}

func (connector *Connector) GetMembers(ctx context.Context, roomID id.RoomID) (map[id.UserID]*event.MemberEventContent, error) {
	rows, err := connector.store.db.QueryContext(ctx, `SELECT user_id, membership FROM local_room_member WHERE room_id=?`, roomID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	members := make(map[id.UserID]*event.MemberEventContent)
	for rows.Next() {
		var userID, membership string
		if err := rows.Scan(&userID, &membership); err != nil {
			return nil, err
		}
		members[id.UserID(userID)] = &event.MemberEventContent{Membership: event.Membership(membership)}
	}
	return members, rows.Err()
}

func (connector *Connector) GetMemberInfo(ctx context.Context, roomID id.RoomID, userID id.UserID) (*event.MemberEventContent, error) {
	var membership string
	err := connector.store.db.QueryRowContext(ctx, `SELECT membership FROM local_room_member WHERE room_id=? AND user_id=?`, roomID, userID).Scan(&membership)
	if err != nil {
		return nil, err
	}
	return &event.MemberEventContent{Membership: event.Membership(membership)}, nil
}

func (connector *Connector) BatchSend(ctx context.Context, roomID id.RoomID, req *mautrix.ReqBeeperBatchSend, extras []*bridgev2.MatrixSendExtra) (*mautrix.RespBeeperBatchSend, error) {
	return nil, errors.New("local batch send is disabled; per-event backfill is required")
}

func (connector *Connector) GenerateDeterministicRoomID(portalKey networkid.PortalKey) id.RoomID {
	return id.RoomID("!" + deterministicID(connector.network, string(portalKey.ID), string(portalKey.Receiver)) + ":" + ServerName)
}

// GenerateDeterministicEventID matches the event ID SaveInbound stores for the
// same message, so bridge replies and backfill name the persisted event.
func (connector *Connector) GenerateDeterministicEventID(roomID id.RoomID, portalKey networkid.PortalKey, messageID networkid.MessageID, partID networkid.PartID) id.EventID {
	return id.EventID("$" + deterministicID(eventDigestRoom(string(roomID)), string(portalKey.ID), string(portalKey.Receiver), string(messageID), string(partID)) + ":" + ServerName)
}

func (connector *Connector) GenerateReactionEventID(roomID id.RoomID, targetMessage *database.Message, sender networkid.UserID, emojiID networkid.EmojiID) id.EventID {
	if targetMessage == nil {
		return ""
	}
	return id.EventID("$" + deterministicID(string(roomID), string(targetMessage.ID), string(targetMessage.PartID), string(sender), string(emojiID)) + ":" + ServerName)
}

func (connector *Connector) ServerName() string {
	return ServerName
}

func deterministicID(parts ...string) string {
	hash := sha256.New()
	for _, part := range parts {
		_, _ = fmt.Fprintf(hash, "%d:%s", len(part), part)
	}
	return hex.EncodeToString(hash.Sum(nil))
}
