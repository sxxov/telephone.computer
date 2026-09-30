package localmatrix

import (
	"context"
	"database/sql"
	"slices"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/util/dbutil"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

type capturedMessageContext struct {
	remote bridgev2.RemoteEvent
	meta   *database.Message
}

type captureMatrixConnector struct {
	bridgev2.MatrixConnector
	capture *capturedMessageContext
}

func (connector *captureMatrixConnector) BotIntent() bridgev2.MatrixAPI {
	return &captureMatrixAPI{
		MatrixAPI: connector.MatrixConnector.BotIntent(),
		capture:   connector.capture,
	}
}

func (connector *captureMatrixConnector) GhostIntent(userID networkid.UserID) bridgev2.MatrixAPI {
	return &captureMatrixAPI{
		MatrixAPI: connector.MatrixConnector.GhostIntent(userID),
		capture:   connector.capture,
	}
}

func (connector *captureMatrixConnector) NewUserIntent(
	ctx context.Context,
	userID id.UserID,
	accessToken string,
) (bridgev2.MatrixAPI, string, error) {
	intent, token, err := connector.MatrixConnector.NewUserIntent(ctx, userID, accessToken)
	if err != nil {
		return nil, "", err
	}
	return &captureMatrixAPI{MatrixAPI: intent, capture: connector.capture}, token, nil
}

type captureMatrixAPI struct {
	bridgev2.MatrixAPI
	capture *capturedMessageContext
}

func (api *captureMatrixAPI) SendMessage(
	ctx context.Context,
	roomID id.RoomID,
	eventType event.Type,
	content *event.Content,
	extra *bridgev2.MatrixSendExtra,
) (*mautrix.RespSendEvent, error) {
	if extra != nil && extra.MessageMeta != nil {
		api.capture.remote = bridgev2.GetRemoteEventFromContext(ctx)
		api.capture.meta = extra.MessageMeta
	}
	return api.MatrixAPI.SendMessage(ctx, roomID, eventType, content, extra)
}

func copyWAMessageEvent(event *connector.WAMessageEvent) *connector.WAMessageEvent {
	copy := *event
	raw := *event.MsgEvent
	raw.Info.MessageSource.BroadcastRecipients = slices.Clone(raw.Info.MessageSource.BroadcastRecipients)
	copy.MsgEvent = &raw
	wrapped := *event.MessageInfoWrapper
	wrapped.Info.MessageSource.BroadcastRecipients = slices.Clone(wrapped.Info.MessageSource.BroadcastRecipients)
	copy.MessageInfoWrapper = &wrapped
	return &copy
}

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
	captured := &capturedMessageContext{}
	captureMatrix := &captureMatrixConnector{MatrixConnector: matrix, capture: captured}
	bridge := bridgev2.NewBridge(bridgeID, dbutilDB, zerolog.Nop(), &bridgeconfig.BridgeConfig{
		CommandPrefix: "!bridge", SplitPortals: true, PortalEventBuffer: 0,
	}, captureMatrix, wa, commands.NewProcessor)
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
	if captured.remote == nil || captured.meta == nil {
		t.Fatal("real WhatsApp callback did not expose its remote context and message metadata")
	}
	originalMessageAt := sourceOriginalMessageAt(captured.remote, "whatsapp", captured.meta)
	if originalMessageAt == nil || !originalMessageAt.Equal(sourceTime) || originalMessageAt.Location() != time.UTC {
		t.Fatalf("qualified original-message time = %v, want UTC %s", originalMessageAt, sourceTime)
	}
	waRemote, ok := captured.remote.(*connector.WAMessageEvent)
	if !ok {
		t.Fatalf("captured remote event has type %T, want *connector.WAMessageEvent", captured.remote)
	}
	assertUnqualified := func(name string, remote bridgev2.RemoteEvent, meta *database.Message) {
		t.Helper()
		if got := sourceOriginalMessageAt(remote, "whatsapp", meta); got != nil {
			t.Errorf("%s original-message time = %s, want unknown", name, got)
		}
	}
	for _, test := range []struct {
		name string
		edit func(*connector.WAMessageEvent, *database.Message)
	}{
		{name: "wrong portal", edit: func(_ *connector.WAMessageEvent, meta *database.Message) {
			meta.Room.ID = networkid.PortalID("wrong-portal")
		}},
		{name: "wrong account", edit: func(_ *connector.WAMessageEvent, meta *database.Message) {
			meta.Room.Receiver = networkid.UserLoginID("15559999")
		}},
		{name: "wrong message", edit: func(_ *connector.WAMessageEvent, meta *database.Message) {
			meta.ID = networkid.MessageID("wrong-message")
		}},
		{name: "wrong wrapped message", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MessageInfoWrapper.Info.ID = "wrong-message"
		}},
		{name: "metadata timestamp mismatch", edit: func(_ *connector.WAMessageEvent, meta *database.Message) {
			meta.Timestamp = meta.Timestamp.Add(time.Second)
		}},
		{name: "raw timestamp mismatch", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MsgEvent.Info.Timestamp = remote.MsgEvent.Info.Timestamp.Add(time.Second)
		}},
		{name: "wrapped timestamp mismatch", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MessageInfoWrapper.Info.Timestamp = remote.MessageInfoWrapper.Info.Timestamp.Add(time.Second)
		}},
		{name: "raw message source mismatch", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MsgEvent.Info.MessageSource.Sender = types.JID{User: "15559999", Server: types.DefaultUserServer}
		}},
		{name: "broadcast recipients mismatch", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MsgEvent.Info.MessageSource.BroadcastRecipients = []types.BroadcastRecipient{{LID: types.JID{User: "15559999", Server: types.HiddenUserServer}}}
		}},
		{name: "history source web message", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MsgEvent.SourceWebMsg = &waWeb.WebMessageInfo{}
		}},
		{name: "unavailable request", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MsgEvent.UnavailableRequestID = "request"
		}},
		{name: "raw edit flag", edit: func(remote *connector.WAMessageEvent, _ *database.Message) { remote.MsgEvent.IsEdit = true }},
		{name: "raw edit attribute", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MsgEvent.Info.Edit = types.EditAttribute("edit")
		}},
		{name: "wrapped edit attribute", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MessageInfoWrapper.Info.Edit = types.EditAttribute("edit")
		}},
		{name: "newsletter metadata", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MsgEvent.NewsletterMeta = &events.NewsletterMessageMeta{}
		}},
		{name: "newsletter edit timestamp", edit: func(remote *connector.WAMessageEvent, _ *database.Message) {
			remote.MsgEvent.NewsletterMeta = &events.NewsletterMessageMeta{EditTS: sourceTime}
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			remote := copyWAMessageEvent(waRemote)
			meta := *captured.meta
			test.edit(remote, &meta)
			assertUnqualified(test.name, remote, &meta)
		})
	}
	if got := sourceOriginalMessageAt(waRemote, "instagram", captured.meta); got != nil {
		t.Errorf("wrong network original-message time = %s, want unknown", got)
	}
	assertUnqualified("missing raw event", &connector.WAMessageEvent{MessageInfoWrapper: waRemote.MessageInfoWrapper}, captured.meta)
	assertUnqualified("missing wrapper", &connector.WAMessageEvent{MsgEvent: waRemote.MsgEvent}, captured.meta)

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
	if events[0].OriginalMessageAt == nil || !events[0].OriginalMessageAt.Equal(sourceTime) {
		t.Fatalf("durable original-message time = %v, want %s", events[0].OriginalMessageAt, sourceTime)
	}
	foreignScope, err := localStore.ReadEvents(ctx, "whatsapp", "15559999", 0, 10)
	if err != nil || len(foreignScope) != 0 {
		t.Fatalf("source event escaped its account scope: %+v, %v", foreignScope, err)
	}
	if handlerFailed {
		t.Fatal("real WhatsApp handler reported failure despite the durable local event")
	}
}
