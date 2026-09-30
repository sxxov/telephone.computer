package localmatrix

import (
	"context"
	"database/sql"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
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

func TestWhatsAppOfflineMessagePreservesSourceTimestamp(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()

	db, err := sql.Open("sqlite3", ":memory:?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	localStore, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	matrix, err := NewConnector(localStore, "whatsapp")
	if err != nil {
		t.Fatal(err)
	}
	wa := &connector.WhatsAppConnector{}
	if err := wa.Config.PostProcess(); err != nil {
		t.Fatal(err)
	}
	dbutilDB, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	bridgeID := networkid.BridgeID("offline-whatsapp-source-time")
	bridge := bridgev2.NewBridge(bridgeID, dbutilDB, zerolog.Nop(), &bridgeconfig.BridgeConfig{
		CommandPrefix: "!bridge", SplitPortals: true, PortalEventBuffer: 0,
	}, matrix, wa, commands.NewProcessor)
	if err := bridge.StartConnectors(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = wa.DeviceStore.Close() })
	t.Cleanup(func() { bridge.StopWithTimeout(time.Second) })

	loginID := networkid.UserLoginID("15550001")
	deviceJID := types.JID{User: string(loginID), Server: types.DefaultUserServer, Device: 1}
	device := wa.DeviceStore.NewDevice()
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
	login, err := owner.NewLogin(ctx, &database.UserLogin{
		ID: loginID, Metadata: &waid.UserLoginMetadata{WADeviceID: 1},
	}, &bridgev2.NewLoginParams{LoadUserLogin: wa.LoadUserLogin})
	if err != nil {
		t.Fatal(err)
	}
	client, ok := login.Client.(*connector.WhatsAppClient)
	if !ok || client.Client == nil {
		t.Fatalf("saved login did not load real WhatsApp client: %T", login.Client)
	}

	chat := types.NewJID("120363000000000001", types.GroupServer)
	sender := types.NewJID("15550002", types.DefaultUserServer)
	portalKey := networkid.PortalKey{ID: networkid.PortalID(chat.String()), Receiver: loginID}
	roomID := matrix.GenerateDeterministicRoomID(portalKey)
	if _, err := matrix.BotIntent().CreateRoom(ctx, &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
		t.Fatal(err)
	}
	if err := bridge.DB.Portal.Insert(ctx, &database.Portal{
		BridgeID: bridgeID, PortalKey: portalKey, MXID: roomID,
	}); err != nil {
		t.Fatal(err)
	}

	sourceTime := time.Date(2026, 9, 29, 12, 34, 56, 789000000, time.UTC)
	message := &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsGroup: true},
			ID:            "offline-source-message", Timestamp: sourceTime,
		},
		Message: &waE2E.Message{Conversation: proto.String("offline fixture text")},
	}
	if !message.Info.Timestamp.Equal(sourceTime) {
		t.Fatalf("synthetic raw source timestamp changed before dispatch: %s", message.Info.Timestamp)
	}
	if message.SourceWebMsg != nil || message.UnavailableRequestID != "" || message.Info.Edit != types.EditAttributeEmpty || message.IsEdit {
		t.Fatal("synthetic message unexpectedly carries history, unavailable-message, or edit markers")
	}
	// PortalEventBuffer is zero, so this exact connector event is handled inline.
	handlerFailed := client.Client.DangerousInternals().DispatchEvent(message)

	messageID := networkid.MessageID(chat.String() + ":" + sender.String() + ":" + string(message.Info.ID))
	var wrappedTimestamp int64
	var mappedMessageID, mappedPortal, mappedReceiver string
	err = db.QueryRowContext(ctx, `
		SELECT id, room_id, room_receiver, timestamp FROM message
		WHERE bridge_id=? AND id=? AND room_id=? AND room_receiver=?
	`, bridgeID, messageID, portalKey.ID, portalKey.Receiver).Scan(
		&mappedMessageID, &mappedPortal, &mappedReceiver, &wrappedTimestamp,
	)
	if err != nil {
		t.Fatalf("read routed bridge message: %v", err)
	}
	if mappedMessageID != string(messageID) || mappedPortal != string(portalKey.ID) || mappedReceiver != string(loginID) {
		t.Fatalf("routed message identity: id=%q portal=%q account=%q", mappedMessageID, mappedPortal, mappedReceiver)
	}
	wrappedTime := time.Unix(0, wrappedTimestamp).UTC()
	if !wrappedTime.Equal(sourceTime) {
		t.Fatalf("wrapped bridge timestamp %s differs from raw source timestamp %s", wrappedTime, sourceTime)
	}
	events, err := localStore.ReadEvents(ctx, "whatsapp", string(loginID), 0, 10)
	if err != nil || len(events) != 1 {
		t.Fatalf("durable local source event after handlerFailed=%v: %+v, %v", handlerFailed, events, err)
	}
	if events[0].Network != "whatsapp" || events[0].AccountID != string(loginID) ||
		events[0].PortalID != string(portalKey.ID) || events[0].ReceiverID != string(loginID) ||
		events[0].MessageID != string(messageID) || events[0].Text != "offline fixture text" ||
		!events[0].SourceTime.Equal(sourceTime) {
		t.Fatalf("durable event lost source routing, text, or timestamp: %+v", events[0])
	}
	foreignScope, err := localStore.ReadEvents(ctx, "whatsapp", "15559999", 0, 10)
	if err != nil || len(foreignScope) != 0 {
		t.Fatalf("source event escaped its account scope: %+v, %v", foreignScope, err)
	}
	if handlerFailed {
		t.Fatal("real WhatsApp handler reported failure despite the durable local event")
	}
}
