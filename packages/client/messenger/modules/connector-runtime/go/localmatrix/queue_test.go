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
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

type queueSendFixtureAPI struct {
	bridgev2.NetworkAPI
	bodies         []string
	txnIDs         []networkid.RawTransactionID
	eventIDs       []id.EventID
	replies        []networkid.MessageID
	beforeResponse func(networkid.RawTransactionID)
}

func (*queueSendFixtureAPI) IsLoggedIn() bool { return true }

func (*queueSendFixtureAPI) Disconnect() {}

func (*queueSendFixtureAPI) GetUserInfo(context.Context, *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	return nil, nil
}

func (*queueSendFixtureAPI) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	return &event.RoomFeatures{Reply: event.CapLevelFullySupported}
}

func (api *queueSendFixtureAPI) HandleMatrixMessage(_ context.Context, message *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
	api.bodies = append(api.bodies, message.Content.Body)
	api.txnIDs = append(api.txnIDs, message.InputTransactionID)
	api.eventIDs = append(api.eventIDs, message.Event.ID)
	if message.ReplyTo == nil {
		api.replies = append(api.replies, "")
	} else {
		api.replies = append(api.replies, message.ReplyTo.ID)
	}
	if api.beforeResponse != nil {
		api.beforeResponse(message.InputTransactionID)
	}
	return &bridgev2.MatrixMessageResponse{DB: &database.Message{
		ID:       networkid.MessageID("source-" + string(message.InputTransactionID)),
		SenderID: "owner-source",
	}}, nil
}

type queueEchoEvent struct {
	portalKey networkid.PortalKey
	messageID networkid.MessageID
}

func (*queueEchoEvent) GetType() bridgev2.RemoteEventType                 { return bridgev2.RemoteEventMessage }
func (echo *queueEchoEvent) GetPortalKey() networkid.PortalKey            { return echo.portalKey }
func (*queueEchoEvent) AddLogContext(log zerolog.Context) zerolog.Context { return log }
func (*queueEchoEvent) GetSender() bridgev2.EventSender {
	return bridgev2.EventSender{IsFromMe: true, Sender: "owner-source"}
}
func (echo *queueEchoEvent) GetID() networkid.MessageID { return echo.messageID }
func (*queueEchoEvent) ConvertMessage(context.Context, *bridgev2.Portal, bridgev2.MatrixAPI) (*bridgev2.ConvertedMessage, error) {
	return &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{
		Type:    event.EventMessage,
		Content: &event.MessageEventContent{MsgType: event.MsgText, Body: "source echo"},
	}}}, nil
}

func TestQueueMatrixEventInterceptsCommandPrefixBeforePortalDispatch(t *testing.T) {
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
	matrix, err := NewConnector(store, "whatsapp")
	if err != nil {
		t.Fatal(err)
	}
	bridgeID := networkid.BridgeID("queue-prefix-fixture")
	dbutilDB, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	bridge := bridgev2.NewBridge(bridgeID, dbutilDB, zerolog.Nop(), &bridgeconfig.BridgeConfig{
		CommandPrefix: "!bridge",
		SplitPortals:  true,
		Permissions: bridgeconfig.PermissionConfig{
			string(OwnerID): &bridgeconfig.Permissions{SendEvents: true, Login: true},
		},
	}, matrix, &historyFixtureNetwork{}, commands.NewProcessor)
	if err := bridge.StartConnectors(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bridge.StopWithTimeout(time.Second) })

	owner, err := bridge.GetUserByMXID(ctx, OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	if !owner.Permissions.SendEvents || owner.Permissions.Commands {
		t.Fatalf("unexpected local owner permissions: %+v", owner.Permissions)
	}
	portalKey := networkid.PortalKey{ID: "chat-fixture", Receiver: "account-fixture"}
	roomID := matrix.GenerateDeterministicRoomID(portalKey)
	if _, err := matrix.BotIntent().CreateRoom(ctx, &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
		t.Fatal(err)
	}
	if err := bridge.DB.Portal.Insert(ctx, &database.Portal{
		BridgeID:  bridgeID,
		PortalKey: portalKey,
		MXID:      roomID,
	}); err != nil {
		t.Fatal(err)
	}

	makeEvent := func(eventID id.EventID, body string) *event.Event {
		return &event.Event{
			Sender: OwnerID,
			RoomID: roomID,
			ID:     eventID,
			Type:   event.EventMessage,
			Content: event.Content{Parsed: &event.MessageEventContent{
				MsgType: event.MsgText,
				Body:    body,
			}},
		}
	}
	commandResult := bridge.QueueMatrixEvent(ctx, makeEvent("$command", "!bridge help"))
	if !commandResult.Ignored || commandResult.Error != nil {
		t.Fatalf("command-prefixed portal message was not intercepted: %+v", commandResult)
	}

	ordinaryResult := bridge.QueueMatrixEvent(ctx, makeEvent("$ordinary", "ordinary portal text"))
	if ordinaryResult.Ignored || ordinaryResult.Error == nil {
		t.Fatalf("ordinary portal message did not reach normal portal/login handling: %+v", ordinaryResult)
	}

	api := &queueSendFixtureAPI{}
	login, err := owner.NewLogin(ctx, &database.UserLogin{ID: portalKey.Receiver}, &bridgev2.NewLoginParams{
		LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
			login.Client = api
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	portal, err := bridge.GetPortalByMXID(ctx, roomID)
	if err != nil || portal == nil {
		t.Fatalf("load local portal: %+v, %v", portal, err)
	}
	for _, input := range []struct{ txnID, body string }{
		{"txn-one", "!bridge help"},
		{"txn-two", "ordinary portal text"},
	} {
		eventID := id.EventID(database.NetworkTxnMXIDPrefix + input.txnID)
		result := portal.Internal().HandleMatrixEvent(ctx, owner, makeEvent(eventID, input.body), false)
		if !result.Success || result.Error != nil {
			t.Fatalf("direct portal send for %q failed: %+v", input.body, result)
		}
		mapped, err := bridge.DB.Message.GetPartByMXID(ctx, eventID)
		if err != nil || mapped == nil || mapped.ID != networkid.MessageID("source-"+input.txnID) {
			t.Fatalf("direct portal send for %q did not persist exact mapping: %+v, %v", input.body, mapped, err)
		}
	}
	if len(api.bodies) != 2 || api.bodies[0] != "!bridge help" || api.bodies[1] != "ordinary portal text" ||
		len(api.txnIDs) != 2 || api.txnIDs[0] != "txn-one" || api.txnIDs[1] != "txn-two" ||
		len(api.eventIDs) != 2 || api.eventIDs[0] != id.EventID(database.NetworkTxnMXIDPrefix+"txn-one") ||
		api.eventIDs[1] != id.EventID(database.NetworkTxnMXIDPrefix+"txn-two") {
		t.Fatalf("direct portal dispatch changed body or transaction identity: %+v", api)
	}
	reply := makeEvent(id.EventID(database.NetworkTxnMXIDPrefix+"txn-reply"), "reply")
	reply.Content.Parsed.(*event.MessageEventContent).RelatesTo = &event.RelatesTo{
		InReplyTo: &event.InReplyTo{EventID: id.EventID(database.NetworkTxnMXIDPrefix + "txn-one")},
	}
	replyResult := portal.Internal().HandleMatrixEvent(ctx, owner, reply, false)
	if !replyResult.Success || len(api.replies) != 3 || api.replies[2] != "source-txn-one" {
		t.Fatalf("direct portal handler lost exact reply mapping: %+v, replies=%v", replyResult, api.replies)
	}

	foreignRoom := makeEvent(id.EventID(database.NetworkTxnMXIDPrefix+"txn-foreign"), "foreign room text")
	foreignRoom.RoomID = "!foreign:telephone.computer.local"
	foreignResult := portal.Internal().HandleMatrixEvent(ctx, owner, foreignRoom, false)
	if !foreignResult.Success || len(api.bodies) != 4 || api.bodies[3] != "foreign room text" {
		t.Fatalf("direct portal handler unexpectedly validated event room: %+v, calls=%v", foreignResult, api.bodies)
	}

	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_direct_mapping BEFORE INSERT ON message WHEN NEW.id='source-txn-missing' BEGIN SELECT RAISE(ABORT, 'fixture mapping failure'); END`); err != nil {
		t.Fatal(err)
	}
	missingEventID := id.EventID(database.NetworkTxnMXIDPrefix + "txn-missing")
	missingResult := portal.Internal().HandleMatrixEvent(ctx, owner, makeEvent(missingEventID, "source accepted, mapping failed"), false)
	mapped, err := bridge.DB.Message.GetPartByMXID(ctx, missingEventID)
	if !missingResult.Success || missingResult.Error != nil || err != nil || mapped != nil {
		t.Fatalf("direct portal result did not expose expected mapping failure: result=%+v mapping=%+v error=%v", missingResult, mapped, err)
	}

	var echoResult bridgev2.EventHandlingResult
	api.beforeResponse = func(txnID networkid.RawTransactionID) {
		echoResult = bridge.QueueRemoteEvent(login, &queueEchoEvent{
			portalKey: portalKey,
			messageID: networkid.MessageID("source-" + string(txnID)),
		})
	}
	echoEventID := id.EventID(database.NetworkTxnMXIDPrefix + "txn-echo")
	echoSendResult := portal.Internal().HandleMatrixEvent(ctx, owner, makeEvent(echoEventID, "echo-before-response"), false)
	echoMapping, err := bridge.DB.Message.GetPartByMXID(ctx, echoEventID)
	if err != nil {
		t.Fatal(err)
	}
	echoParts, err := bridge.DB.Message.GetAllPartsByID(ctx, portalKey.Receiver, "source-txn-echo")
	if err != nil {
		t.Fatal(err)
	}
	if !echoResult.Success || !echoSendResult.Success || echoMapping != nil ||
		len(echoParts) != 1 || echoParts[0].MXID == echoEventID {
		t.Fatalf("echo before response must leave the outbound event unmapped despite handler success: incoming=%+v outgoing=%+v outbound=%+v parts=%+v", echoResult, echoSendResult, echoMapping, echoParts)
	}

	api.beforeResponse = nil
	lateEventID := id.EventID(database.NetworkTxnMXIDPrefix + "txn-late-echo")
	lateSendResult := portal.Internal().HandleMatrixEvent(ctx, owner, makeEvent(lateEventID, "response-before-echo"), false)
	lateEchoResult := bridge.QueueRemoteEvent(login, &queueEchoEvent{
		portalKey: portalKey,
		messageID: "source-txn-late-echo",
	})
	lateMapping, err := bridge.DB.Message.GetPartByMXID(ctx, lateEventID)
	if err != nil {
		t.Fatal(err)
	}
	if !lateSendResult.Success || !lateEchoResult.Ignored || lateMapping == nil ||
		lateMapping.ID != "source-txn-late-echo" {
		t.Fatalf("echo after response should preserve the outbound mapping: outgoing=%+v incoming=%+v mapping=%+v", lateSendResult, lateEchoResult, lateMapping)
	}
}
