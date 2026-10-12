package localmatrix

import (
	"context"
	"database/sql"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/rs/zerolog"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/util/dbutil"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

type sendStatusFixture struct {
	ctx    context.Context
	db     *sql.DB
	store  *Store
	bridge *bridgev2.Bridge
	portal networkid.PortalKey
	login  *bridgev2.UserLogin
}

func newSendStatusFixture(t *testing.T) *sendStatusFixture {
	t.Helper()
	ctx := context.Background()
	db, err := sql.Open("sqlite3", ":memory:?_foreign_keys=on")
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
	whatsapp := &wa.WhatsAppConnector{}
	if err := whatsapp.Config.PostProcess(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = whatsapp.DeviceStore.Close() })
	dbutilDB, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	bridgeID := networkid.BridgeID("telephone-computer-whatsapp")
	bridge := bridgev2.NewBridge(bridgeID, dbutilDB, zerolog.Nop(), &bridgeconfig.BridgeConfig{
		CommandPrefix: "!bridge", SplitPortals: true, PortalEventBuffer: 0,
	}, connector, whatsapp, commands.NewProcessor)
	if err := bridge.StartConnectors(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bridge.StopWithTimeout(time.Second) })
	loginID := networkid.UserLoginID("15550001")
	deviceJID := types.JID{User: string(loginID), Server: types.DefaultUserServer, Device: 1}
	device := whatsapp.DeviceStore.NewDevice()
	device.ID = &deviceJID
	device.Account = &waAdv.ADVSignedDeviceIdentity{
		Details: []byte{1}, AccountSignatureKey: make([]byte, 32), AccountSignature: make([]byte, 64), DeviceSignature: make([]byte, 64),
	}
	if err := device.Save(ctx); err != nil {
		t.Fatal(err)
	}
	owner, err := bridge.GetUserByMXID(ctx, OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := owner.NewLogin(ctx, &database.UserLogin{ID: loginID, Metadata: &waid.UserLoginMetadata{WADeviceID: 1}}, &bridgev2.NewLoginParams{
		LoadUserLogin: whatsapp.LoadUserLogin,
	})
	if err != nil {
		t.Fatal(err)
	}
	chat := types.NewJID("120363000000000001", types.GroupServer)
	portal := networkid.PortalKey{ID: networkid.PortalID(chat.String()), Receiver: loginID}
	roomID := connector.GenerateDeterministicRoomID(portal)
	if _, err := connector.BotIntent().CreateRoom(ctx, &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
		t.Fatal(err)
	}
	if err := bridge.DB.Portal.Insert(ctx, &database.Portal{BridgeID: bridgeID, PortalKey: portal, MXID: roomID}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_account_lineage(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES('whatsapp',?,'telephone-computer-whatsapp',?,?, 'send-status-attempt',?,'2026-10-01T00:00:00Z')`,
		string(portal.Receiver), OwnerID, store.ConnectionID(), legacyLinkEpoch); err != nil {
		t.Fatal(err)
	}
	return &sendStatusFixture{ctx: ctx, db: db, store: store, bridge: bridge, portal: portal, login: login}
}

func (fixture *sendStatusFixture) addCanonicalRevision(t *testing.T, rawID string) (string, string) {
	t.Helper()
	when := time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC)
	client, ok := fixture.login.Client.(*wa.WhatsAppClient)
	if !ok || client.Client == nil {
		t.Fatalf("synthetic saved login did not load WhatsApp client: %T", fixture.login.Client)
	}
	chat := types.NewJID("120363000000000001", types.GroupServer)
	sender := types.JID{User: string(fixture.portal.Receiver), Server: types.DefaultUserServer}
	raw := &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsFromMe: true, IsGroup: true},
			ID:            rawID, Timestamp: when,
		},
		Message: &waE2E.Message{Conversation: proto.String("source accepted synthetic reply")},
	}
	if failed := client.Client.DangerousInternals().DispatchEvent(raw); failed {
		t.Fatal("synthetic own-message callback reported failure")
	}
	var eventID, messageID, partID string
	err := fixture.db.QueryRowContext(fixture.ctx, `SELECT event_id,message_id,part_id FROM local_event WHERE network='whatsapp' AND account_id=? AND portal_id=? AND original_message_at IS NOT NULL`,
		string(fixture.portal.Receiver), string(fixture.portal.ID)).Scan(&eventID, &messageID, &partID)
	if err != nil {
		t.Fatal(err)
	}
	// Inject a storage-only current revision to exercise projection lookup. It is
	// not evidence of a WhatsApp source edit.
	if _, err := fixture.store.SaveInbound(fixture.ctx, InboundMessage{
		Network: "whatsapp", AccountID: string(fixture.portal.Receiver), PortalID: string(fixture.portal.ID),
		ReceiverID: string(fixture.portal.Receiver), MessageID: messageID, PartID: partID, RevisionID: "current-revision",
		SenderID: string(fixture.portal.Receiver), SourceTime: when, Text: "current edited body",
	}); err != nil {
		t.Fatal(err)
	}
	return eventID, messageID
}

func TestReadSendStatusUsesCurrentCanonicalRevisionAndScrubsRemoval(t *testing.T) {
	fixture := newSendStatusFixture(t)
	command := testSendCommand(string(fixture.portal.Receiver), "canonical-command")
	command.PortalID = string(fixture.portal.ID)
	record, _, err := fixture.store.ClaimLinkedSend(fixture.ctx, command, "canonical-raw", "$canonical-command", legacyLinkEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.BeginSendDispatch(fixture.ctx, command.AccountID, command.CommandID, "canonical-raw"); err != nil {
		t.Fatal(err)
	}
	eventID, messageID := fixture.addCanonicalRevision(t, "canonical-raw")
	view, err := fixture.store.ReadSendStatus(fixture.ctx, fixture.bridge.DB, "whatsapp", command.AccountID, command.PortalID, command.CommandID)
	if err != nil || view == nil {
		t.Fatalf("read canonical send status: view=%+v err=%v", view, err)
	}
	if view.Disposition != "canonical" || view.Message == nil || view.Message.EventID == eventID || view.Message.RevisionID != "current-revision" || view.Message.Text != "current edited body" || !view.CanReply {
		t.Fatalf("status did not use current mapped canonical revision: record=%+v disposition=%q message=%+v canReply=%t", record, view.Disposition, view.Message, view.CanReply)
	}
	// The status read resolves the bound observation directly, independent of any recent-event page.
	if view.Record.EchoEventID == nil || *view.Record.EchoEventID != eventID {
		t.Fatalf("canonical status lost its exact bound event: %+v", view.Record.EchoEventID)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{
		Network: "whatsapp", AccountID: command.AccountID, PortalID: command.PortalID, ReceiverID: command.AccountID,
		MessageID: messageID, MappedEventID: eventID,
	}); err != nil {
		t.Fatal(err)
	}
	view, err = fixture.store.ReadSendStatus(fixture.ctx, fixture.bridge.DB, "whatsapp", command.AccountID, command.PortalID, command.CommandID)
	if err != nil || view == nil {
		t.Fatalf("read removed send status: view=%+v err=%v", view, err)
	}
	if view.Disposition != "removed" || view.Message == nil || !view.Message.Removed || view.Message.Text != "" || view.Message.MediaHandle != "" || view.CanReply {
		t.Fatalf("removed status exposed content or reply capability: disposition=%q message=%+v canReply=%t", view.Disposition, view.Message, view.CanReply)
	}
}

func TestReadSendStatusesReturnsBoundedDescendingLookaheadPage(t *testing.T) {
	fixture := newSendStatusFixture(t)
	for i := range 18 {
		command := testSendCommand(string(fixture.portal.Receiver), "page-command-"+string(rune('a'+i)))
		command.PortalID = string(fixture.portal.ID)
		if _, err := fixture.store.ClaimSend(fixture.ctx, command, "page-raw-"+string(rune('a'+i)), "$page-event-"+string(rune('a'+i))); err != nil {
			t.Fatalf("claim page command %d: %v", i, err)
		}
	}
	page, err := fixture.store.ReadSendStatuses(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), 0, MaxSendPageRecords)
	if err != nil {
		t.Fatal(err)
	}
	if len(page) != MaxSendPageRecords+1 {
		t.Fatalf("first page length=%d, want %d rows including lookahead", len(page), MaxSendPageRecords+1)
	}
	seen := make(map[string]struct{}, MaxSendPageRecords)
	for index, view := range page {
		if view.Record.Sequence <= 0 || view.Disposition != "provisional" || view.Record.Command.PortalID != string(fixture.portal.ID) {
			t.Fatalf("unexpected page item %d: %+v", index, view)
		}
		if index > 0 && page[index-1].Record.Sequence <= view.Record.Sequence {
			t.Fatalf("page ordinals are not descending at %d: %d then %d", index, page[index-1].Record.Sequence, view.Record.Sequence)
		}
		if index < MaxSendPageRecords {
			seen[view.Record.Command.CommandID] = struct{}{}
		}
	}
	before := page[MaxSendPageRecords-1].Record.Sequence
	next, err := fixture.store.ReadSendStatuses(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), before, MaxSendPageRecords)
	if err != nil {
		t.Fatal(err)
	}
	if len(next) != 2 {
		t.Fatalf("second page length=%d, want 2 remaining rows", len(next))
	}
	for _, view := range next {
		if _, exists := seen[view.Record.Command.CommandID]; exists {
			t.Fatalf("keyset page repeated command %q", view.Record.Command.CommandID)
		}
	}
	if _, err := fixture.store.ReadSendStatuses(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), 0, MaxSendPageRecords+1); err == nil {
		t.Fatal("status page accepted a limit above the maximum")
	}
	if _, err := fixture.store.ReadSendStatuses(fixture.ctx, fixture.bridge.DB, "whatsapp", string(fixture.portal.Receiver), string(fixture.portal.ID), -1, MaxSendPageRecords); err == nil {
		t.Fatal("status page accepted a negative ordinal cursor")
	}
}
