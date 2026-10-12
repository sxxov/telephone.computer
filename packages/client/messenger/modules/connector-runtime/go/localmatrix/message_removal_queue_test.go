package localmatrix

import (
	"context"
	"database/sql"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/rs/zerolog"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

type messageRemovalQueueFixture struct {
	ctx       context.Context
	db        *sql.DB
	store     *Store
	bridge    *bridgev2.Bridge
	connector *Connector
	matrix    *removeFailureMatrixConnector
	login     *bridgev2.UserLogin
	portal    networkid.PortalKey
}

func newMessageRemovalQueueFixture(t *testing.T) *messageRemovalQueueFixture {
	t.Helper()
	ctx := context.Background()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	connector, err := NewConnector(store, "whatsapp")
	if err != nil {
		t.Fatal(err)
	}
	dbutilDB, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	bridgeID := networkid.BridgeID("message-removal-queue-fixture")
	matrix := &removeFailureMatrixConnector{MatrixConnector: connector, db: db}
	bridge := bridgev2.NewBridge(bridgeID, dbutilDB, zerolog.Nop(), &bridgeconfig.BridgeConfig{
		CommandPrefix: "!bridge", SplitPortals: true, PortalEventBuffer: 0,
		Permissions: bridgeconfig.PermissionConfig{
			string(OwnerID): &bridgeconfig.Permissions{Login: true, SendEvents: true},
		},
	}, matrix, &historyFixtureNetwork{}, commands.NewProcessor)
	if err := bridge.StartConnectors(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bridge.StopWithTimeout(time.Second) })
	key := networkid.PortalKey{ID: "chat-removal-fixture", Receiver: "account-removal-fixture"}
	roomID := connector.GenerateDeterministicRoomID(key)
	if _, err := connector.BotIntent().CreateRoom(ctx, &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
		t.Fatal(err)
	}
	if err := bridge.DB.Portal.Insert(ctx, &database.Portal{
		BridgeID: bridgeID, PortalKey: key, MXID: roomID,
	}); err != nil {
		t.Fatal(err)
	}
	user, err := bridge.GetUserByMXID(ctx, OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := user.NewLogin(ctx, &database.UserLogin{ID: key.Receiver}, &bridgev2.NewLoginParams{
		LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
			login.Client = &queueSendFixtureAPI{}
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	return &messageRemovalQueueFixture{ctx: ctx, db: db, store: store, bridge: bridge,
		connector: connector, matrix: matrix, login: login, portal: key}
}

func (fixture *messageRemovalQueueFixture) saveMappedPart(t *testing.T, messageID, partID, body string) {
	t.Helper()
	ts := time.Date(2026, 9, 30, 10, 0, 0, 0, time.UTC)
	eventID, err := fixture.store.SaveInbound(fixture.ctx, InboundMessage{
		Network: "whatsapp", AccountID: string(fixture.portal.Receiver), PortalID: string(fixture.portal.ID),
		ReceiverID: string(fixture.portal.Receiver), MessageID: messageID, PartID: partID,
		RevisionID: "0", SenderID: "peer-removal-fixture", SourceTime: ts, Text: body,
		MediaHandle: "mxc://telephone.computer.local/fixture-reference",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.bridge.DB.Message.Insert(fixture.ctx, &database.Message{
		ID: networkid.MessageID(messageID), PartID: networkid.PartID(partID), MXID: id.EventID(eventID),
		Room: fixture.portal, SenderID: "peer-removal-fixture", Timestamp: ts,
	}); err != nil {
		t.Fatal(err)
	}
}

func (fixture *messageRemovalQueueFixture) remove(messageID networkid.MessageID, portal networkid.PortalKey, onlyForMe bool) bridgev2.EventHandlingResult {
	return fixture.removeFrom(fixture.login, messageID, portal, onlyForMe)
}

func (fixture *messageRemovalQueueFixture) removeFrom(login *bridgev2.UserLogin, messageID networkid.MessageID,
	portal networkid.PortalKey, onlyForMe bool) bridgev2.EventHandlingResult {
	return login.QueueRemoteEvent(&simplevent.MessageRemove{
		EventMeta: simplevent.EventMeta{
			Type:      bridgev2.RemoteEventMessageRemove,
			PortalKey: portal,
			Timestamp: time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC),
		},
		TargetMessage: messageID,
		OnlyForMe:     onlyForMe,
	})
}

func TestPublicQueueDoesNotBindRemotePortalToCallingLogin(t *testing.T) {
	fixture := newMessageRemovalQueueFixture(t)
	fixture.saveMappedPart(t, "source-message", "body", "account-local body")
	owner, err := fixture.bridge.GetUserByMXID(fixture.ctx, OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	foreignLogin, err := owner.NewLogin(fixture.ctx, &database.UserLogin{ID: "other-account"}, &bridgev2.NewLoginParams{
		LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
			login.Client = &queueSendFixtureAPI{}
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	result := fixture.removeFrom(foreignLogin, "source-message", fixture.portal, true)
	if !result.Success || result.Error != nil {
		t.Fatalf("synthetic foreign login callback outcome = %+v", result)
	}
	items, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
	if err != nil || len(items) != 1 || !items[0].Removed {
		t.Fatalf("synthetic foreign login did not reproduce current public queue behavior: %+v, %v", items, err)
	}
}

func TestPublicMessageRemoveQueuePersistsOneMultipartAccountLocalObservation(t *testing.T) {
	fixture := newMessageRemovalQueueFixture(t)
	fixture.saveMappedPart(t, "source-message", "body", "private body")
	fixture.saveMappedPart(t, "source-message", "attachment", "private caption")

	result := fixture.remove("source-message", fixture.portal, true)
	if !result.Success || result.Error != nil {
		t.Fatalf("public account-local removal route failed: %+v", result)
	}
	items, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
	if err != nil || len(items) != 1 || !items[0].Removed || items[0].MessageID != "source-message" ||
		items[0].PartID != "" || !items[0].SourceTime.IsZero() || items[0].OriginalMessageAt != nil || items[0].Text != "" {
		t.Fatalf("removal reader projection = %+v, %v; want one body-free parent observation", items, err)
	}
	var bodyRows, mappingRows int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM local_event
		WHERE message_id='source-message' AND (text<>'' OR media_handle<>'')`).Scan(&bodyRows); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM message WHERE id='source-message'`).Scan(&mappingRows); err != nil {
		t.Fatal(err)
	}
	if bodyRows != 0 || mappingRows != 0 {
		t.Fatalf("post-removal source body rows=%d, Bridge mapping rows=%d; want both cleared", bodyRows, mappingRows)
	}

	duplicate := fixture.remove("source-message", fixture.portal, true)
	if !duplicate.Ignored || duplicate.Error != nil {
		t.Fatalf("duplicate after Bridge removed its mappings = %+v; want ignored unknown target", duplicate)
	}
	items, err = fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
	if err != nil || len(items) != 1 || !items[0].Removed {
		t.Fatalf("duplicate created another removal observation: %+v, %v", items, err)
	}
}

func TestPublicMessageRemoveQueueFailsClosedForUnscopedAndUnknownTargets(t *testing.T) {
	t.Run("redaction metadata mismatch", func(t *testing.T) {
		for _, test := range []struct {
			name   string
			mutate func(*database.Message)
		}{
			{name: "portal", mutate: func(meta *database.Message) { meta.Room.ID = "other-chat" }},
			{name: "account", mutate: func(meta *database.Message) { meta.Room.Receiver = "other-account" }},
			{name: "message target", mutate: func(meta *database.Message) { meta.ID = "other-message" }},
			{name: "part", mutate: func(meta *database.Message) { meta.PartID = "other-part" }},
			{name: "mapped event ID", mutate: func(meta *database.Message) { meta.MXID = "$other-event" }},
		} {
			t.Run(test.name, func(t *testing.T) {
				fixture := newMessageRemovalQueueFixture(t)
				fixture.saveMappedPart(t, "source-message", "body", "keep this body")
				fixture.matrix.mutatePart = test.mutate
				result := fixture.remove("source-message", fixture.portal, true)
				if result.Success || result.Error == nil {
					t.Fatalf("mismatched redaction metadata result = %+v; want failure", result)
				}
				items, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
				if err != nil || len(items) != 1 || items[0].Removed || items[0].Text != "keep this body" {
					t.Fatalf("mismatched redaction metadata changed local source: %+v, %v", items, err)
				}
			})
		}
	})

	t.Run("first local write failure loses Bridge mapping", func(t *testing.T) {
		fixture := newMessageRemovalQueueFixture(t)
		fixture.saveMappedPart(t, "source-message", "body", "keep this body")
		if _, err := fixture.db.ExecContext(fixture.ctx, `CREATE TRIGGER fail_first_removal BEFORE INSERT ON local_message_removal
			BEGIN SELECT RAISE(ABORT, 'fixture first removal failure'); END`); err != nil {
			t.Fatal(err)
		}
		result := fixture.remove("source-message", fixture.portal, true)
		if result.Success || result.Error == nil {
			t.Fatalf("first local removal write failure = %+v; want non-success", result)
		}
		items, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
		if err != nil || len(items) != 1 || items[0].Removed || items[0].Text != "keep this body" {
			t.Fatalf("failed first write created a false tombstone or scrubbed body: %+v, %v", items, err)
		}
		var mappings int
		if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM message WHERE id='source-message'`).Scan(&mappings); err != nil {
			t.Fatal(err)
		}
		if mappings != 0 {
			t.Fatalf("pinned Bridge failure boundary changed: mappings=%d, want dropped mappings", mappings)
		}
		duplicate := fixture.remove("source-message", fixture.portal, true)
		if !duplicate.Ignored || duplicate.Error != nil {
			t.Fatalf("duplicate after first-write failure = %+v; want ignored unknown target", duplicate)
		}
	})

	t.Run("unscoped global removal", func(t *testing.T) {
		fixture := newMessageRemovalQueueFixture(t)
		fixture.saveMappedPart(t, "source-message", "body", "keep this body")
		result := fixture.remove("source-message", fixture.portal, false)
		if result.Success || result.Error == nil {
			t.Fatalf("global removal unexpectedly persisted through account-local route: %+v", result)
		}
		items, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
		if err != nil || len(items) != 1 || items[0].Removed || items[0].Text != "keep this body" {
			t.Fatalf("unscoped removal changed local source message: %+v, %v", items, err)
		}
	})

	t.Run("unknown target", func(t *testing.T) {
		fixture := newMessageRemovalQueueFixture(t)
		result := fixture.remove("missing-message", fixture.portal, true)
		if !result.Ignored || result.Error != nil {
			t.Fatalf("unknown target result = %+v; want ignored", result)
		}
		items, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
		if err != nil || len(items) != 0 {
			t.Fatalf("unknown target created a false deletion: %+v, %v", items, err)
		}
	})

	t.Run("wrong portal and account", func(t *testing.T) {
		for _, key := range []networkid.PortalKey{
			{ID: "other-chat", Receiver: "account-removal-fixture"},
			{ID: "chat-removal-fixture", Receiver: "other-account"},
		} {
			fixture := newMessageRemovalQueueFixture(t)
			fixture.saveMappedPart(t, "source-message", "body", "keep this body")
			result := fixture.remove("source-message", key, true)
			if !result.Ignored || result.Error != nil {
				t.Fatalf("mismatched portal/account %+v result = %+v; want ignored", key, result)
			}
			items, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
			if err != nil || len(items) != 1 || items[0].Removed || items[0].Text != "keep this body" {
				t.Fatalf("mismatched portal/account changed source message: %+v, %v", items, err)
			}
		}
	})
}

func TestPublicMessageRemoveQueueReportsFailureAfterCommittedFirstPartTombstone(t *testing.T) {
	fixture := newMessageRemovalQueueFixture(t)
	fixture.saveMappedPart(t, "source-message", "first", "first body")
	fixture.saveMappedPart(t, "source-message", "second", "second body")
	fixture.matrix.failAfterFirstRedaction = true
	// The first redaction commits the parent observation and scrub. Remove the
	// second mapped observation before Bridge processes its already loaded part.
	// This injects a later-part persistence failure without forging remote context.
	result := fixture.remove("source-message", fixture.portal, true)
	if result.Success || result.Error == nil {
		t.Fatalf("later mapped-part failure result = %+v; want whole-operation failure", result)
	}
	items, err := fixture.store.ReadEvents(fixture.ctx, "whatsapp", string(fixture.portal.Receiver), 0, 10)
	if err != nil || len(items) != 1 || !items[0].Removed {
		t.Fatalf("committed first-part tombstone was lost after later failure: %+v, %v", items, err)
	}
}

type removeFailureMatrixConnector struct {
	bridgev2.MatrixConnector
	db                      *sql.DB
	redactions              int
	failAfterFirstRedaction bool
	mutatePart              func(*database.Message)
}

func (connector *removeFailureMatrixConnector) BotIntent() bridgev2.MatrixAPI {
	return &removeFailureIntent{MatrixAPI: connector.MatrixConnector.BotIntent(), connector: connector}
}

func (connector *removeFailureMatrixConnector) GhostIntent(userID networkid.UserID) bridgev2.MatrixAPI {
	return &removeFailureIntent{MatrixAPI: connector.MatrixConnector.GhostIntent(userID), connector: connector}
}

type removeFailureIntent struct {
	bridgev2.MatrixAPI
	connector *removeFailureMatrixConnector
}

func (intent *removeFailureIntent) SendMessage(ctx context.Context, roomID id.RoomID, eventType event.Type,
	content *event.Content, extra *bridgev2.MatrixSendExtra) (*mautrix.RespSendEvent, error) {
	if eventType == event.EventRedaction && extra != nil && extra.MessageMeta != nil && intent.connector.mutatePart != nil {
		intent.connector.mutatePart(extra.MessageMeta)
	}
	response, err := intent.MatrixAPI.SendMessage(ctx, roomID, eventType, content, extra)
	if err == nil && eventType == event.EventRedaction {
		intent.connector.redactions++
		if intent.connector.failAfterFirstRedaction && intent.connector.redactions == 1 {
			_, err = intent.connector.db.ExecContext(ctx, `DELETE FROM local_event WHERE message_id='source-message' AND part_id='second'`)
			if err != nil {
				return nil, err
			}
		}
	}
	return response, err
}
