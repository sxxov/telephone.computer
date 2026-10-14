package localmatrix

import (
	"context"
	"database/sql"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

func TestMatrixMessageAcknowledgesOnlyPersistedSourceEvent(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	connector, err := NewConnector(store, "whatsapp")
	if err != nil {
		t.Fatal(err)
	}
	intent := connector.BotIntent()
	portal := networkid.PortalKey{ID: "chat-1", Receiver: "account-1"}
	roomID := connector.GenerateDeterministicRoomID(portal)
	if _, err := intent.CreateRoom(ctx, &mautrix.ReqCreateRoom{
		BeeperLocalRoomID: roomID,
		Invite:            []id.UserID{"@peer:telephone.computer.local"},
		InitialState: []*event.Event{{
			Type: event.StateTopic, Content: event.Content{Parsed: &event.TopicEventContent{Topic: "source topic"}},
		}},
	}); err != nil {
		t.Fatal(err)
	}
	members, err := connector.GetMembers(ctx, roomID)
	if err != nil || members["@peer:telephone.computer.local"].Membership != event.MembershipInvite {
		t.Fatalf("initial room members: %+v, %v", members, err)
	}
	var topic string
	if err := db.QueryRowContext(ctx, `SELECT content FROM local_room_state WHERE room_id=? AND event_type=?`, roomID, event.StateTopic.Type).Scan(&topic); err != nil || topic != `{"topic":"source topic"}` {
		t.Fatalf("initial room state not persisted as its content: %q, %v", topic, err)
	}
	extra := &bridgev2.MatrixSendExtra{MessageMeta: &database.Message{
		ID: "message-1", Room: portal, SenderID: "peer-1", Timestamp: time.Date(2026, 9, 28, 8, 0, 0, 0, time.UTC),
	}}
	content := &event.Content{Parsed: &event.MessageEventContent{Body: "hello"}}
	first, err := intent.SendMessage(ctx, roomID, event.EventMessage, content, extra)
	if err != nil {
		t.Fatal(err)
	}
	if first.EventID != connector.GenerateDeterministicEventID(roomID, portal, "message-1", "") {
		t.Fatal("stored event ID differs from bridge backfill and reply identity")
	}
	second, err := intent.SendMessage(ctx, roomID, event.EventMessage, content, extra)
	if err != nil || first.EventID != second.EventID {
		t.Fatalf("idempotent replay: %+v, %v", second, err)
	}
	events, err := store.ReadEvents(ctx, "whatsapp", "account-1", 0, 100)
	if err != nil || len(events) != 1 || events[0].Text != "hello" {
		t.Fatalf("stored event: %+v, %v", events, err)
	}
	unscopedEdit := &event.Content{Parsed: &event.MessageEventContent{
		Body: "* changed", NewContent: &event.MessageEventContent{Body: "changed"},
	}}
	if _, err := intent.SendMessage(ctx, roomID, event.EventMessage, unscopedEdit, extra); err == nil {
		t.Fatal("edit without a scoped source event was stored as a base message")
	}
	events, err = store.ReadEvents(ctx, "whatsapp", "account-1", 0, 100)
	if err != nil || len(events) != 1 {
		t.Fatalf("unscoped edit changed local events: %+v, %v", events, err)
	}
	if _, err := intent.SendMessage(ctx, connector.GenerateDeterministicRoomID(networkid.PortalKey{ID: "other", Receiver: "account-1"}), event.EventMessage, content, extra); err == nil {
		t.Fatal("cross-room source event acknowledged")
	}
	if _, err := intent.SendMessage(ctx, roomID, event.EventMessage, content, nil); err == nil {
		t.Fatal("message without source identity acknowledged")
	}
	foreignMedia := &event.Content{Parsed: &event.MessageEventContent{Body: "file", URL: "mxc://foreign/file"}}
	if _, err := intent.SendMessage(ctx, roomID, event.EventMessage, foreignMedia, extra); err == nil {
		t.Fatal("foreign media handle acknowledged")
	}
	if err := intent.MarkUnread(ctx, "!missing:telephone.computer.local", true); err == nil {
		t.Fatal("unknown room unread state acknowledged")
	}
}
