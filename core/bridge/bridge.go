// Package bridge is the core's Matrix side (RFC §5.3): bridgev2's MatrixConnector and MatrixAPI, which write
// core.sqlite's rows as bridgev2 calls them, with no homeserver behind them. Every network reaches the core this way,
// as bridgev2 events carrying Matrix content, so nothing here names a network.
//
// bridgev2 decides what happened and who did it: which login sent a message from which device, which message a reply
// quotes, what a chat is tagged. This side records its decisions as rows. Each Matrix id it mints is the key of the row
// it names (ids.go), so bridgev2's ids name the core's rows directly. Each call is one transaction, and a batch of
// history is one transaction too.
package bridge

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"

	"go.mau.fi/util/exhttp"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
)

// The room tags this side reads as pinned and archived. A network package's config sets its connector's pinned_tag
// and archive_tag to them, and bridgev2's only_bridge_tags to both.
const (
	PinnedTag  = event.RoomTagFavourite
	ArchiveTag = event.RoomTagLowPriority
)

// Connector is one bridge's Matrix side, writing to core.sqlite. Each network's bridgev2.Bridge has its own, all over
// one store.
type Connector struct {
	store   *store.Store
	log     *slog.Logger
	bridge  *bridgev2.Bridge
	dial    *exhttp.ClientSettings
	workers outboxWorkers
	holds   outboxHolds
	// live names the states besides Connected and Backfilling in which the network's client says its connection is up
	// (SetLiveState), or is nil for none.
	live LiveState
	// isShared is the network's fact of which conversations every member shares (SetIsShared), or nil for none.
	isShared func(networkid.PortalID) bool
	// media is the directory of the files the user sends from this device (OutboxFile.Staged), and stagedLimit the
	// largest file WriteStaged writes there: StagedLimit, which a test lowers.
	media       string
	stagedLimit int64
	// history is the chats' history as their network tells it, which RunHistory keeps (history.go).
	history history
	// typing is who is typing in each chat now, in memory only (typing.go).
	typing typing
	// started is the goroutines Open starts on the bridge, which Stop waits for, so none reads or writes after the
	// bridge stops: bridgev2's backfill queue and post-start pass, and the history workers.
	started sync.WaitGroup
}

var (
	_ bridgev2.MatrixConnector                 = (*Connector)(nil)
	_ bridgev2.MatrixConnectorWithHTTPSettings = (*Connector)(nil)
)

// New is the Matrix side of a bridge that writes to s, for bridgev2.NewBridge, whose outbox sends the files in the
// directory media (OutboxFile.Staged). It logs to log, a logger of shared/logging's, what it fails to record where
// bridgev2 expects no error back.
func New(s *store.Store, media string, log *slog.Logger) *Connector {
	return &Connector{store: s, log: log, media: media, workers: newOutboxWorkers(), stagedLimit: StagedLimit,
		history: newHistory(), holds: newOutboxHolds(), typing: newTyping()}
}

// LiveState reports whether a login whose client reported state has its connection up, though the state is neither
// Connected nor Backfilling: a network whose client reports a live connection as another state says which here.
type LiveState func(state status.BridgeState) bool

// SetLiveState sets the states, besides Connected and Backfilling, in which the network's client has its connection
// up, and returns c.
func (c *Connector) SetLiveState(live LiveState) *Connector {
	c.live = live
	return c
}

// SetIsShared sets the network's fact of which conversations every member shares, by their portal id, and returns c.
// Unset, the network shares none.
func (c *Connector) SetIsShared(isShared func(networkid.PortalID) bool) *Connector {
	c.isShared = isShared
	return c
}

// SetDialSettings sets the settings bridgev2 asks this side for, which a connector builds its HTTP clients and sockets
// from, and returns c. Unset, they are bridgev2's default.
func (c *Connector) SetDialSettings(settings exhttp.ClientSettings) *Connector {
	c.dial = &settings
	return c
}

// GetHTTPClientSettings is how the bridge's network clients dial: as SetDialSettings set, else
// exhttp.SensibleClientSettings, bridgev2's default.
func (c *Connector) GetHTTPClientSettings() exhttp.ClientSettings {
	if c.dial == nil {
		return exhttp.SensibleClientSettings
	}
	return *c.dial
}

func (c *Connector) Init(br *bridgev2.Bridge) { c.bridge = br }

// Start does nothing: the bridge runs again on a live core whenever the lifecycle restarts it (RestartBridge), and what
// a start would sweep, the staged files no send names, outlives every bridge with core.sqlite and the media directory.
// A sweep then would take the file of a send that has staged it but not yet queued it, so the lifecycle sweeps once
// per core instead (SweepStaged).
func (c *Connector) Start(context.Context) error { return nil }

// PreStop closes the outbox before bridgev2 disconnects the accounts. Workers in flight can finish until it cancels
// its background context.
func (c *Connector) PreStop() {
	c.workers.Lock()
	defer c.workers.Unlock()
	c.workers.closed = true
}

// Stop ends the typing timers so none fires after the bridge, and wakes each open chat to an empty bar.
// The core closes core.sqlite after every bridge.
func (c *Connector) Stop() { c.typing.stop() }

// GetCapabilities says this side takes a batch of history in one call, that the rooms it makes join everyone bridgev2
// invites, and that a person's whole profile, their identifiers included, is set in one call (intent.SetProfile).
func (c *Connector) GetCapabilities() *bridgev2.MatrixCapabilities {
	return &bridgev2.MatrixCapabilities{AutoJoinInvites: true, BatchSending: true, ExtraProfileMeta: true,
		ReplaceEntireProfile: true}
}

func (c *Connector) readNetworkID() string { return c.bridge.Network.GetName().NetworkID }

func (c *Connector) ParseGhostMXID(user id.UserID) (networkid.UserID, bool) {
	return parseGhostID(user)
}

func (c *Connector) FormatGhostMXID(user networkid.UserID) id.UserID { return formatGhostID(user) }

// GhostIntent acts as a person on the network, whose rows say they sent it.
func (c *Connector) GhostIntent(user networkid.UserID) bridgev2.MatrixAPI {
	return &intent{c: c, mxid: formatGhostID(user)}
}

// NewUserIntent acts as the user, whom bridgev2 sends as for what any of their logins did on any device: their own
// messages, reads, tags and mutes. It needs no access token.
func (c *Connector) NewUserIntent(_ context.Context, user id.UserID, token string) (bridgev2.MatrixAPI, string, error) {
	if user != UserID {
		return nil, token, fmt.Errorf("new user intent: only %s is a user here", UserID)
	}
	return &intent{c: c, mxid: UserID, user: true}, token, nil
}

// BotIntent acts as the bridge, which makes rooms and sets their state.
func (c *Connector) BotIntent() bridgev2.MatrixAPI { return &intent{c: c, mxid: botID} }

// handOver hands evt to bridgev2 as the user's, as Matrix delivers an event: a room event is sent by UserID, and an
// ephemeral one, such as a receipt, names its user in its content.
func (c *Connector) handOver(ctx context.Context, evt *event.Event) bridgev2.EventHandlingResult {
	if evt.Type.Class != event.EphemeralEventType {
		evt.Sender = UserID
	}
	return c.bridge.QueueMatrixEvent(ctx, evt)
}

// SendBridgeStatus records a login's state on its account. The bridge's own state, which names no login, is not
// recorded. A login in Connected, Backfilling or a state the network calls live (SetLiveState) lets its sends go and
// wakes those left waiting for it, if any, unless the lifecycle has parked it (outboxHolds). The outbox
// holds the sends of a login in any other state, but one signed out, which no connection ends: bridgev2 refuses its
// sends, and they fail (writeSendOutcome). A deleted login's final status can arrive after the erase and would
// recreate the account.
func (c *Connector) SendBridgeStatus(ctx context.Context, state *status.BridgeState) error {
	if state.UserID == "" || state.RemoteID == "" {
		return nil
	}
	report := reportWaiting
	switch {
	case state.StateEvent == status.StateConnected || state.StateEvent == status.StateBackfilling ||
		c.live != nil && c.live(*state):
		report = reportConnected
	case isSignedOut(state.StateEvent):
		report = reportSignedOut
	}
	c.workers.Lock()
	defer c.workers.Unlock()
	var recorded bool
	err := c.write(ctx, "bridge status", func(q *coredb.Queries) error {
		account, err := c.readLiveAccount(ctx, q, state.RemoteID)
		if errors.Is(err, errLoginGone) {
			return nil
		} else if err != nil {
			return err
		}
		recorded = true
		return q.SetAccountState(ctx, coredb.SetAccountStateParams{ID: account, State: string(state.StateEvent),
			Name: state.RemoteName})
	})
	if err != nil || !recorded {
		return err
	}
	c.holds.reported[state.RemoteID] = report
	return c.wakeConnectedWorkers(ctx, state.RemoteID)
}

// isSignedOut reports whether a login in a bridge state is signed out, which no connection ends: bridgev2's own wait
// for a login to connect excludes these states, the ones the user reads as unlinked. A login that reported no state
// yet ("") is not.
func isSignedOut(state status.BridgeStateEvent) bool {
	return ConvertSyncState(state) == corev1.SyncState_SYNC_STATE_UNLINKED
}

// holdsLogin reports whether bridgev2 still holds login. In this core only an unlink deletes a login (account's
// unlinkAccount): bridgev2's other callers of UserLogin.Delete are its provisioning, its commands and another Matrix
// user's login, none of which runs here.
func (c *Connector) holdsLogin(login networkid.UserLoginID) bool {
	return c.bridge.GetCachedUserLoginByID(login) != nil
}

// errLoginGone refuses a write for a login bridgev2 has deleted.
var errLoginGone = errors.New("bridgev2 deleted the login")

// readLiveAccount returns the id of login's account, made on first use, or errLoginGone once bridgev2 has deleted the
// login. What reaches this side for a login after its delete (the last state its queue sends, an event already queued
// for a portal) must write nothing, since its account may be erased by then and the write would bring the account
// back. It runs in a write, so it is ordered with that erase, which follows the delete. bridgev2 holds the cache lock
// it takes here across reads of its own file and a connector's LoadUserLogin, so a network package's LoadUserLogin
// must never wait for core.sqlite.
func (c *Connector) readLiveAccount(ctx context.Context, q *coredb.Queries, login networkid.UserLoginID) (int64,
	error,
) {
	if !c.holdsLogin(login) {
		return 0, errLoginGone
	}
	return q.ReadAccount(ctx, coredb.ReadAccountParams{Network: c.readNetworkID(), LoginID: string(login)})
}

// RecordLinkedAccount writes the account of a login a link has just completed, by readLiveAccount's rule, so account
// ids number in link order whatever order bridgev2's status queues drain in. A login bridgev2 has deleted meanwhile,
// as an unlink just after the link deletes it, writes nothing, so no erased account comes back. A bridge whose Matrix
// side is not this one has no account to write.
func RecordLinkedAccount(ctx context.Context, br *bridgev2.Bridge, login networkid.UserLoginID) error {
	c, ok := br.Matrix.(*Connector)
	if !ok {
		return nil
	}
	return c.write(ctx, "linked account", func(q *coredb.Queries) error {
		_, err := c.readLiveAccount(ctx, q, login)
		if errors.Is(err, errLoginGone) {
			return nil
		}
		return err
	})
}

// SendMessageStatus records what became of the user's command on the network, found by its command id, the event id it
// went under: a send from this device, which the network took or refused (writeSendOutcome), or the user's reaction or
// their taking one back (writeReactionOutcome). Any other names a part: a delivery receipt, the recipient's device
// having the message.
func (c *Connector) SendMessageStatus(ctx context.Context, ms *bridgev2.MessageStatus,
	evt *bridgev2.MessageStatusEventInfo,
) {
	part, ok := parseEventID(evt.SourceEventID)
	if !ok {
		if ms.Status != event.MessageStatusPending {
			c.finishWorkerSend(evt.SourceEventID, c.writeCommandOutcome(ctx, evt.SourceEventID, ms, evt.NewEventID))
		}
		return
	}
	if part.kind != partIDKind || ms.Status != event.MessageStatusSuccess || len(ms.DeliveredTo) == 0 {
		return
	}
	err := c.write(ctx, "message status", func(q *coredb.Queries) error {
		return q.SetPartStatus(ctx, coredb.SetPartStatusParams{ChatID: part.chat, SourceID: formatSourceID(part.message),
			Part: part.part, Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED,
			Was: corev1.MessageStatus_MESSAGE_STATUS_SENT})
	})
	if err != nil {
		// bridgev2 takes no answer: the part stays sent until the next receipt moves it on.
		c.log.ErrorContext(ctx, "a delivery receipt was not recorded", logging.Attr.LogErrClass(err))
	}
}

var (
	// errNotQueued is an event bridgev2 took no action on, such as one for a room it holds no portal of.
	errNotQueued = errors.New("bridgev2 ignored the event")
	// errNotOurs is a room, event or content URI this side never minted.
	errNotOurs = errors.New("an id this side never minted")
)

// GenerateContentURI names a network's media, which the network fetches when the user opens it.
func (c *Connector) GenerateContentURI(_ context.Context, media networkid.MediaID) (id.ContentURIString, error) {
	return formatContentURI(media), nil
}

// ParseContentURI is the network media a content URI names.
func (c *Connector) ParseContentURI(_ context.Context, uri id.ContentURIString) (networkid.MediaID, error) {
	media, ok := parseMediaURI(uri)
	if !ok {
		return nil, fmt.Errorf("parse content uri: %w", errNotOurs)
	}
	return media, nil
}

// botPowerLevel is the level bridgev2 gives the bridge bot in every room it makes (portal.go's createMatrixRoom): the
// bot changes the room's rules as the source does, so no change is refused for want of a level.
const botPowerLevel = 9001

// GetPowerLevels answers a room's power levels as they stand (readRoomRules), with the bridge bot at its level, so a
// change the source states in part reaches bridgev2 as a difference from them: an announcement group made open again
// states the level a message needs alone.
func (c *Connector) GetPowerLevels(ctx context.Context, room id.RoomID) (*event.PowerLevelsEventContent, error) {
	levels := &event.PowerLevelsEventContent{}
	if chat, ok := parseChatRoomID(room); ok {
		_, stored, err := c.readRoomRules(ctx, chat)
		if err != nil {
			return nil, fmt.Errorf("get power levels: %w", err)
		}
		if err := json.Unmarshal([]byte(stored), levels); err != nil {
			return nil, fmt.Errorf("get power levels: %w", err)
		}
	}
	levels.EnsureUserLevel(botID, botPowerLevel)
	return levels, nil
}

// GetMembers answers the user's membership of a room as it stands, and no one else's: ghosts have none here. A sync of
// the room's members then leaves a user who is in the room alone, instead of inviting them and joining them again.
func (c *Connector) GetMembers(ctx context.Context, room id.RoomID) (map[id.UserID]*event.MemberEventContent, error) {
	members := map[id.UserID]*event.MemberEventContent{}
	if chat, ok := parseChatRoomID(room); ok {
		membership, _, err := c.readRoomRules(ctx, chat)
		if err != nil {
			return nil, fmt.Errorf("get members: %w", err)
		}
		members[UserID] = &event.MemberEventContent{Membership: membership}
	}
	return members, nil
}

// readRoomRules returns the user's membership of a chat's room and its power levels, as JSON, as the room last stated
// them. A chat that is gone has the room of one that states none.
func (c *Connector) readRoomRules(ctx context.Context, chat int64) (membership event.Membership, levels string, err error) {
	err = c.store.Read(ctx, func(q *coredb.Queries) error {
		rules, err := q.ReadChatRoomRules(ctx, chat)
		membership, levels = event.Membership(rules.Membership), rules.PowerLevels
		return err
	})
	if errors.Is(err, sql.ErrNoRows) {
		return event.MembershipJoin, "{}", nil
	}
	return membership, levels, err
}

func (c *Connector) GetMemberInfo(context.Context, id.RoomID, id.UserID) (*event.MemberEventContent, error) {
	return nil, nil
}

// BatchSend writes a batch of history, as bridgev2's backfill sends it, in one transaction. Each event's id is the one
// GenerateDeterministicEventID or GenerateReactionEventID gave it, and its extra says who sent it and which message
// and part it is. Once it commits, RunHistory refreshes the chat's history row.
func (c *Connector) BatchSend(ctx context.Context, room id.RoomID, req *mautrix.ReqBeeperBatchSend,
	extras []*bridgev2.MatrixSendExtra,
) (*mautrix.RespBeeperBatchSend, error) {
	chat, ok := parseChatRoomID(room)
	if !ok {
		return nil, fmt.Errorf("batch send: %w", errNotOurs)
	}
	if len(extras) != len(req.Events) {
		return nil, fmt.Errorf("batch send: %d events with %d extras", len(req.Events), len(extras))
	}
	ids := make([]id.EventID, len(req.Events))
	err := c.writeOrErase(ctx, "batch send", func(q *coredb.Queries) (bool, error) {
		arrived, err := startArrivalWrite(ctx, q, chat)
		if err != nil {
			return false, err
		}
		err = writeBatch(ctx, q, &arrived, req, extras, ids)
		return arrived.dropped, err
	})
	if err != nil {
		return nil, err
	}
	c.history.markForRefresh(chat)
	return &mautrix.RespBeeperBatchSend{EventIDs: ids}, nil
}

// writeBatch writes a backfill batch's parts and reactions to the chat arrived writes to, then its end, and the read
// mark when the user had read the batch.
func writeBatch(ctx context.Context, q *coredb.Queries, arrived *arrivalWrite,
	req *mautrix.ReqBeeperBatchSend, extras []*bridgev2.MatrixSendExtra, ids []id.EventID,
) error {
	chat := arrived.chat
	var last *database.Message
	for i, evt := range req.Events {
		ids[i] = evt.ID
		extra := extras[i]
		switch {
		case extra.MessageMeta != nil:
			content, ok := evt.Content.Parsed.(*event.MessageEventContent)
			if !ok || !isTimelineType(evt.Type) {
				continue
			}
			if _, err := arrived.insert(ctx, q, extra.MessageMeta, content, evt.Content.Raw,
				extra.MessageMeta.IsDoublePuppeted); err != nil {
				return err
			}
			last = extra.MessageMeta
		case extra.ReactionMeta != nil:
			// bridgev2 backfills the user's reaction, from any device, as the user (UserID).
			err := writeReaction(ctx, q, chat, extra.ReactionMeta, evt.Content.Parsed, evt.Sender == UserID)
			if err != nil {
				return err
			}
		}
	}
	if err := arrived.updateChat(ctx, q); err != nil {
		return err
	}
	if req.MarkReadBy == "" || last == nil {
		return nil
	}
	// The user had read the batch: up to its last part, the newest.
	return writeReadToPart(ctx, q, chat, string(last.ID), string(last.PartID))
}

// isTimelineType reports whether events of a type are messages the timeline shows: messages and stickers. bridgev2
// sends others as messages too, such as poll votes, which are no row of their own.
func isTimelineType(t event.Type) bool { return t == event.EventMessage || t == event.EventSticker }

// GenerateDeterministicRoomID is the room id bridgev2 asks for a portal's room by. CreateRoom reads the portal from
// it, and answers the chat's own room id.
func (c *Connector) GenerateDeterministicRoomID(key networkid.PortalKey) id.RoomID {
	return formatPortalRoomID(key)
}

// GenerateDeterministicEventID is a message part's event id: its row's key.
func (c *Connector) GenerateDeterministicEventID(room id.RoomID, _ networkid.PortalKey, message networkid.MessageID,
	part networkid.PartID,
) id.EventID {
	chat, _ := parseChatRoomID(room)
	return formatPartEventID(chat, message, part)
}

// GenerateReactionEventID is a reaction's event id, from the reaction's key. bridgev2 may name no target part.
func (c *Connector) GenerateReactionEventID(room id.RoomID, target *database.Message, sender networkid.UserID,
	emoji networkid.EmojiID,
) id.EventID {
	chat, _ := parseChatRoomID(room)
	if target == nil {
		return generateUnkeyedEventID()
	}
	return formatReactionEventID(chat, target.ID, target.PartID, sender, emoji)
}

func (c *Connector) ServerName() string { return IDServerName }

// write runs fn in one transaction on core.sqlite. Its error names what failed, not the rows: bridgev2 logs it.
func (c *Connector) write(ctx context.Context, what string, fn func(*coredb.Queries) error) error {
	if err := c.store.Write(ctx, fn); err != nil {
		return fmt.Errorf("%s: %w", what, err)
	}
	return nil
}

// erase is write for a change that deletes content, such as a redaction's (store's Erase), which truncates the WAL
// after it commits. A WAL left untruncated leaves the change standing: erase logs that and answers nil, since bridgev2
// takes an error for a delete that did not happen, and the next erase truncates the WAL.
func (c *Connector) erase(ctx context.Context, what string, fn func(*coredb.Queries) error) error {
	return c.writeOrErase(ctx, what, func(q *coredb.Queries) (bool, error) { return true, fn(q) })
}

// writeOrErase is write for a change that learns only as it runs whether it deletes content, such as a reply that
// drops the options held for the message it answers (reply_options_reply): fn reports whether it did, and the change
// then erases as erase does (store's WriteOrErase). The options may echo other members' memories, and a later unassign
// finds nothing left to drop, so their words must not stay in the WAL past the change that dropped them (C12).
func (c *Connector) writeOrErase(ctx context.Context, what string, fn func(*coredb.Queries) (bool, error)) error {
	err := c.store.WriteOrErase(ctx, fn)
	if errors.Is(err, store.ErrNotScrubbed) {
		c.log.ErrorContext(ctx, "a delete's WAL was not truncated", logging.Attr.LogErrClass(err))
		return nil
	}
	if err != nil {
		return fmt.Errorf("%s: %w", what, err)
	}
	return nil
}

// InitialBackfill is how many of a chat's latest messages its first backfill brings at once. Older history comes by
// the backfill queue.
const InitialBackfill = 50

// Stop waits for outbox settlement and the goroutines Open started after bridgev2 cancels its background context.
// It also ends the login state queues that bridgev2 keeps until the logins are deleted. bridgev2's Stop signals its
// backfill queue but does not wait for it; the queue's batch ends with the context bridgev2 cancels, and its backoff
// with the stop, which it watches, so the wait lasts only as long as the network takes to answer a cancel.
func Stop(br *bridgev2.Bridge) {
	br.Stop()
	if matrix, ok := br.Matrix.(*Connector); ok {
		matrix.workers.running.Wait()
		matrix.started.Wait()
	}
	for _, login := range br.GetAllCachedUserLogins() {
		login.BridgeState.Destroy()
	}
}

// Network is the connector, bridge configuration and liveness probe supplied by a network package, how its clients
// dial (nil for bridgev2's default), what it tells of its chats' history beyond bridgev2's (History), the states
// besides Connected and Backfilling in which its client's connection is up (LiveState; nil for none), and which
// conversations every member shares (IsShared; nil for none).
type Network struct {
	// Connector names each send before the network takes it, so the outbox keeps that name and a repeat of the send
	// reaches the chat once: a network that cannot does not run in the core. It names the network (GetName), and is
	// the connector of every bridge Open builds unless NewConnector is set.
	Connector bridgev2.TransactionIDGeneratingNetwork
	// NewConnector makes a connector of its own for each bridge Open builds. A connector whose goroutines outlive its
	// bridge's Stop needs one: bridgev2 points a connector at the bridge built over it (Init), so a connector shared
	// with the next bridge would hand them a bridge that has not started, whose background context is nil. Nil for a
	// connector that leaves nothing running past Stop, which every bridge may share.
	NewConnector func() bridgev2.TransactionIDGeneratingNetwork
	Config       *bridgeconfig.BridgeConfig
	Probe        Probe
	// AwaitReconnect waits up to within for a login's client to connect again after a reset closed its connection,
	// which the client reopens on its own after the reset returns, and fails if within runs out first or the login was
	// disconnected on purpose. It proves nothing alive: the lifecycle probes once it returns. Nil for a network whose
	// reset returns once it has reconnected.
	AwaitReconnect func(login *bridgev2.UserLogin, within time.Duration) error
	Dial           *exhttp.ClientSettings
	History        History
	Live           LiveState
	// IsShared reports whether a portal id names a conversation that is the same for every member's account, such as
	// a group, whose canonical id is then the conversation's own (shared/canon.FormatCanonicalID). Every other chat
	// is one account's view, such as a direct chat, whose id names the other side. Only the network package knows
	// which ids those are: under SplitPortals every portal's key names its login, so the key no longer tells.
	IsShared func(networkid.PortalID) bool
}

// Probe proves a login's connection alive by a round trip to its network: the one thing a network package adds to
// the lifecycle (RFC 5.6). It fails when the login is not connected, and returns by the time ctx ends, whatever the
// network does: Foreground waits for every probe, so one that outlives ctx holds Foreground past its deadline.
type Probe func(ctx context.Context, login *bridgev2.UserLogin) error

// Open opens the network's own database under dir and loads its existing logins, which the lifecycle connects, and
// returns the bridge with its Matrix side over s and the original SQL handle for SQLite maintenance. A background
// bridge is bridgev2's own background mode, which RunOnce sets for a process that only syncs while the app is away:
// past the schema upgrades it runs no data migration and no loop, and a chat it makes backfills nothing, so a second
// process over the app's files leaves those to the app.
func Open(ctx context.Context, dir string, s *store.Store, network *Network, background bool, log *slog.Logger) (
	*bridgev2.Bridge, *Connector, *sql.DB, error,
) {
	path := formatNetworkPath(dir, network)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, nil, nil, err
	}
	db, err := store.OpenNetwork(path)
	if err != nil {
		return nil, nil, nil, err
	}
	// The files the user sends wait here until they are sent or fail for good (OutboxFile).
	sending := filepath.Join(dir, "sending")
	if err := os.MkdirAll(sending, 0700); err != nil {
		return nil, nil, nil, errors.Join(err, db.Close())
	}
	matrix := New(s, sending, log).SetHistory(network.History).SetLiveState(network.Live).SetIsShared(network.IsShared)
	if network.Dial != nil {
		matrix.SetDialSettings(*network.Dial)
	}
	connector := network.Connector
	if network.NewConnector != nil {
		connector = network.NewConnector()
	}
	br, err := Build(db, matrix, connector, network.Config, log)
	if err != nil {
		return nil, nil, nil, errors.Join(err, db.Close())
	}
	br.Background = background
	ctx = br.Log.WithContext(ctx)
	if err := br.StartConnectors(ctx); err != nil {
		Stop(br)
		return nil, nil, nil, err
	}
	if _, err := br.GetUsersToStart(ctx); err != nil {
		Stop(br)
		return nil, nil, nil, err
	}
	// What bridgev2's Start does after it starts the logins, which the lifecycle connects instead: the backfill queue,
	// which StartLogins alone starts, until the bridge stops; then the post-start pass, on the bridge's own context,
	// since Start's ends when Start answers. Beside the queue, the Matrix side keeps the chats' history rows and
	// drives their full syncs through it, until the bridge stops. A background bridge runs none of them, as bridgev2's
	// StartLogins and PostStart run none in the background: the full syncs go through the queue.
	if background {
		return br, matrix, db, nil
	}
	matrix.started.Go(br.RunBackfillQueue)
	matrix.started.Go(func() { matrix.RunHistory(br.BackgroundCtx) })
	matrix.started.Go(func() { br.PostStart(br.BackgroundCtx) })
	return br, matrix, db, nil
}

// RemoveNetworkFile removes the network's own database under dir, which Open opens, whole: the bridge over it must
// have stopped, and the handle Open returned must hold no connection (store.AwaitNetworkReleased). A file already gone
// is no error.
func RemoveNetworkFile(dir string, network *Network) error {
	return store.RemoveNetwork(formatNetworkPath(dir, network))
}

// formatNetworkPath is where the network's own database lives under the core's data directory dir.
func formatNetworkPath(dir string, network *Network) string {
	return filepath.Join(dir, "networks", network.Connector.GetName().NetworkID+".sqlite")
}
