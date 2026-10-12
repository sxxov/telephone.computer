package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"telephone.computer/connector-runtime/localmatrix"
)

type replyDisplayResponse struct {
	Kind      string     `json:"kind"`
	CommandID string     `json:"commandId"`
	Text      *string    `json:"text"`
	Event     *pageEvent `json:"event"`
	CanReply  *bool      `json:"canReply"`
}

type replyDisplayPulse struct {
	network, connectionID, generation string
}

type replyDisplayPulseSink struct {
	pulses chan replyDisplayPulse
}

func (sink *replyDisplayPulseSink) OnLocalChange(network, connectionID, generation string) {
	sink.pulses <- replyDisplayPulse{network: network, connectionID: connectionID, generation: generation}
}

type replyDisplayMappingGate struct {
	entered chan *database.Message
	release chan struct{}
	fail    bool
}

type replyDisplayMatrixConnector struct {
	bridgev2.MatrixConnector
	gate *replyDisplayMappingGate
}

func (connector *replyDisplayMatrixConnector) BotIntent() bridgev2.MatrixAPI {
	return &replyDisplayMatrixAPI{MatrixAPI: connector.MatrixConnector.BotIntent(), gate: connector.gate}
}

func (connector *replyDisplayMatrixConnector) GhostIntent(userID networkid.UserID) bridgev2.MatrixAPI {
	return &replyDisplayMatrixAPI{MatrixAPI: connector.MatrixConnector.GhostIntent(userID), gate: connector.gate}
}

func (connector *replyDisplayMatrixConnector) NewUserIntent(ctx context.Context, userID id.UserID, accessToken string) (bridgev2.MatrixAPI, string, error) {
	intent, token, err := connector.MatrixConnector.NewUserIntent(ctx, userID, accessToken)
	if err != nil {
		return nil, "", err
	}
	return &replyDisplayMatrixAPI{MatrixAPI: intent, gate: connector.gate}, token, nil
}

type replyDisplayMatrixAPI struct {
	bridgev2.MatrixAPI
	gate *replyDisplayMappingGate
}

func (api *replyDisplayMatrixAPI) SendMessage(ctx context.Context, roomID id.RoomID, eventType event.Type, content *event.Content, extra *bridgev2.MatrixSendExtra) (*mautrix.RespSendEvent, error) {
	response, err := api.MatrixAPI.SendMessage(ctx, roomID, eventType, content, extra)
	if err != nil || api.gate == nil || extra == nil || extra.MessageMeta == nil {
		return response, err
	}
	api.gate.entered <- extra.MessageMeta
	<-api.gate.release
	if api.gate.fail {
		return nil, errors.New("synthetic failure after local source commit")
	}
	return response, nil
}

func loadOfflineReplyDisplayLogin(t *testing.T, runtime *Runtime, accountID string, ownLID types.JID) *bridgev2.UserLogin {
	t.Helper()
	ctx := context.Background()
	source, ok := runtime.bridge.Network.(*nativeWhatsAppConnector)
	if !ok {
		t.Fatalf("WhatsApp connector = %T", runtime.bridge.Network)
	}
	client := source.WhatsAppConnector
	jid := types.NewADJID(accountID, 0, 1)
	device := client.DeviceStore.NewDevice()
	device.ID = &jid
	device.LID = ownLID
	device.Account = &waAdv.ADVSignedDeviceIdentity{
		Details: []byte{}, AccountSignature: make([]byte, 64),
		AccountSignatureKey: make([]byte, 32), DeviceSignature: make([]byte, 64),
	}
	if err := device.Save(ctx); err != nil {
		t.Fatal(err)
	}
	owner, err := runtime.bridge.GetUserByMXID(ctx, localmatrix.OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := owner.NewLogin(ctx, &database.UserLogin{
		ID:       networkid.UserLoginID(accountID),
		Metadata: &waid.UserLoginMetadata{WADeviceID: uint16(jid.Device)},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return login
}

func createAcceptedReplyDisplayCommand(t *testing.T, runtime *Runtime, accountID, portalID, commandID string) (string, string) {
	t.Helper()
	ctx := context.Background()
	epoch, err := runtime.store.RecordFirstWhatsAppLineage(ctx, "telephone-computer-whatsapp", accountID, "reply-display-"+accountID)
	if err != nil {
		t.Fatal(err)
	}
	command := localmatrix.SendCommand{
		Network: "whatsapp", AccountID: accountID, PortalID: portalID,
		CommandID: commandID, Text: "accepted local send quote 中文",
	}
	rawID := "raw-" + commandID
	record, _, err := runtime.store.ClaimLinkedSend(ctx, command, rawID, "$"+commandID, epoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = runtime.store.BeginSendDispatch(ctx, accountID, commandID, rawID); err != nil {
		t.Fatal(err)
	}
	if _, err = runtime.store.SetLinkedSendStatus(ctx, record, epoch, localmatrix.SendSourceConfirmed, true); err != nil {
		t.Fatal(err)
	}
	return rawID, command.Text
}

func readReplyDisplay(t *testing.T, runtime *Runtime, chat chatRef, messageID string, part *string, revision string) replyDisplayResponse {
	t.Helper()
	request := map[string]any{
		"chat": chat, "messageId": messageID,
	}
	if part != nil {
		request["partId"] = *part
	}
	if revision != "" {
		request["revisionId"] = revision
	}
	encoded, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	result, err := runtime.ReadLocalReplyTarget(runtime.connectionID, runtime.generation, string(encoded))
	if err != nil {
		t.Fatal(err)
	}
	var response replyDisplayResponse
	if err := json.Unmarshal([]byte(result), &response); err != nil {
		t.Fatalf("decode reply display %s: %v", result, err)
	}
	return response
}

func TestReadLocalReplyTargetAcceptsCapturedOwnPNAndLIDWithoutConnection(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	accountID := "60123456821"
	ownLID := types.NewJID("6012345682199", types.HiddenUserServer)
	login := loadOfflineReplyDisplayLogin(t, runtime, accountID, ownLID)
	outer, ok := login.Client.(*wa.WhatsAppClient)
	if !ok || outer.Client.IsConnected() || outer.Client.IsLoggedIn() {
		t.Fatalf("offline synthetic source unexpectedly connected: client=%T", login.Client)
	}
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: types.NewJID("120363412345678901", types.GroupServer).String()}
	rawID, text := createAcceptedReplyDisplayCommand(t, runtime, accountID, chat.ConversationID, "reply-display-command")
	chatJID, err := types.ParseJID(chat.ConversationID)
	if err != nil {
		t.Fatal(err)
	}
	selfPN := types.NewJID(accountID, types.DefaultUserServer)
	for name, sender := range map[string]types.JID{"own PN": selfPN, "own LID": ownLID} {
		t.Run(name, func(t *testing.T) {
			messageID := string(waid.MakeMessageID(chatJID, sender, types.MessageID(rawID)))
			response := readReplyDisplay(t, runtime, chat, messageID, nil, "")
			if response.Kind != "accepted_local_send" || response.CommandID != "reply-display-command" || response.Text == nil || *response.Text != text || response.Event != nil || response.CanReply != nil {
				t.Fatalf("offline own-sender quote result: %+v", response)
			}
		})
	}
	if outer.Client.IsConnected() || outer.Client.IsLoggedIn() {
		t.Fatal("reply display caused the offline source client to connect")
	}
}

func TestReadLocalReplyTargetRejectsForeignAndInventedQuoteIdentity(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	accountID := "60123456822"
	ownLID := types.NewJID("6012345682299", types.HiddenUserServer)
	login := loadOfflineReplyDisplayLogin(t, runtime, accountID, ownLID)
	outer := login.Client.(*wa.WhatsAppClient)
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: types.NewJID("120363412345678902", types.GroupServer).String()}
	rawID, _ := createAcceptedReplyDisplayCommand(t, runtime, accountID, chat.ConversationID, "reply-display-denial-command")
	chatJID, err := types.ParseJID(chat.ConversationID)
	if err != nil {
		t.Fatal(err)
	}
	selfPN := types.NewJID(accountID, types.DefaultUserServer)
	foreign := types.NewJID("60123450000", types.DefaultUserServer)
	foreignID := string(waid.MakeMessageID(chatJID, foreign, types.MessageID(rawID)))
	validID := string(waid.MakeMessageID(chatJID, selfPN, types.MessageID(rawID)))
	malformedCanonical := chat.ConversationID + "@ignored:" + selfPN.String() + ":" + rawID

	cases := []struct {
		name     string
		message  string
		part     *string
		revision string
	}{
		{name: "foreign sender shares raw send id", message: foreignID},
		{name: "invented part", message: validID, part: stringPointer("invented-part")},
		{name: "invented revision", message: validID, revision: "invented-revision"},
		{name: "malformed parse", message: "not-a-waid-message-id"},
		{name: "noncanonical parse roundtrip", message: malformedCanonical},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			response := readReplyDisplay(t, runtime, chat, test.message, test.part, test.revision)
			if response.Kind != "unavailable" || response.CommandID != "" || response.Text != nil || response.Event != nil || response.CanReply != nil {
				t.Fatalf("invalid quote identity was displayed: %+v", response)
			}
		})
	}
	if outer.Client.IsConnected() || outer.Client.IsLoggedIn() {
		t.Fatal("denied offline quote checks changed source connection state")
	}
}

func stringPointer(value string) *string { return &value }

func nextReplyDisplayPulse(t *testing.T, sink *replyDisplayPulseSink) replyDisplayPulse {
	t.Helper()
	select {
	case pulse := <-sink.pulses:
		return pulse
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for local change pulse")
		return replyDisplayPulse{}
	}
}

func TestWhatsAppProducerPulsesBracketBridgeMapping(t *testing.T) {
	for _, failAfterCommit := range []bool{false, true} {
		name := "source completion"
		if failAfterCommit {
			name = "maintained handler failure after local commit"
		}
		t.Run(name, func(t *testing.T) {
			runtime := openWhatsAppSourceRuntime(t)
			accountID := "60123456831"
			chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: types.NewJID("120363412345678931", types.GroupServer).String()}
			chatJID, err := types.ParseJID(chat.ConversationID)
			if err != nil {
				t.Fatal(err)
			}
			sender := types.NewJID("60123456832", types.DefaultUserServer)
			sourceMessageID := string(waid.MakeMessageID(chatJID, sender, types.MessageID("offline-reply-display-producer")))
			message := &events.Message{
				Info: types.MessageInfo{
					MessageSource: types.MessageSource{Chat: chatJID, Sender: sender, IsGroup: true},
					ID:            "offline-reply-display-producer", Timestamp: time.Date(2026, 10, 6, 9, 30, 0, 0, time.UTC),
				},
				Message: &waE2E.Message{Conversation: proto.String("producer fixture replyable text")},
			}
			gate := &replyDisplayMappingGate{entered: make(chan *database.Message, 1), release: make(chan struct{}), fail: failAfterCommit}
			releaseGate := sync.OnceFunc(func() { close(gate.release) })
			defer releaseGate()
			baseMatrix := runtime.bridge.Matrix
			runtime.bridge.Matrix = &replyDisplayMatrixConnector{MatrixConnector: baseMatrix, gate: gate}
			runtime.bridge.Config.PortalEventBuffer = 0

			sink := &replyDisplayPulseSink{pulses: make(chan replyDisplayPulse, 8)}
			runtime.SetLocalChangeSink(sink)
			initial := nextReplyDisplayPulse(t, sink)
			if initial.network != "whatsapp" || initial.connectionID != runtime.connectionID || initial.generation != runtime.generation {
				t.Fatalf("initial activation pulse has wrong scope: %+v", initial)
			}

			login := loadOfflineReplyDisplayLogin(t, runtime, accountID, types.NewJID("6012345683199", types.HiddenUserServer))
			client, ok := login.Client.(*wa.WhatsAppClient)
			if !ok || client.Client == nil || client.Client.IsConnected() {
				t.Fatalf("synthetic producer client is not offline: %T", login.Client)
			}
			portalKey := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(accountID)}
			roomID := baseMatrix.GenerateDeterministicRoomID(portalKey)
			if _, err := baseMatrix.BotIntent().CreateRoom(context.Background(), &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
				t.Fatal(err)
			}
			if err := runtime.bridge.DB.Portal.Insert(context.Background(), &database.Portal{BridgeID: runtime.bridge.ID, PortalKey: portalKey, MXID: roomID}); err != nil {
				t.Fatal(err)
			}

			handlerDone := make(chan bool, 1)
			go func() { handlerDone <- client.Client.DangerousInternals().DispatchEvent(message) }()
			var meta *database.Message
			select {
			case meta = <-gate.entered:
			case <-time.After(3 * time.Second):
				t.Fatal("WhatsApp producer did not reach the local mapping boundary")
			}
			storePulse := nextReplyDisplayPulse(t, sink)
			if storePulse.network != "whatsapp" || storePulse.connectionID != runtime.connectionID || storePulse.generation != runtime.generation {
				t.Fatalf("store pulse has wrong scope: %+v", storePulse)
			}
			rows, err := runtime.store.ReadEvents(context.Background(), "whatsapp", accountID, 0, 10)
			if err != nil || len(rows) != 1 || rows[0].Text != "producer fixture replyable text" {
				t.Fatalf("store pulse preceded local event commit: rows=%+v err=%v", rows, err)
			}
			assertBridgeMappingCount(t, runtime, meta, 0)
			assertUnmappedReplyDisplay(t, runtime, chat, sourceMessageID)
			releaseGate()

			var handlerFailed bool
			select {
			case handlerFailed = <-handlerDone:
			case <-time.After(3 * time.Second):
				t.Fatal("WhatsApp producer dispatch did not finish")
			}
			if handlerFailed != failAfterCommit {
				t.Fatalf("maintained WhatsApp handler failed=%t, want %t", handlerFailed, failAfterCommit)
			}
			if failAfterCommit {
				assertBridgeMappingCount(t, runtime, meta, 0)
				assertUnmappedReplyDisplay(t, runtime, chat, sourceMessageID)
				return
			}

			assertBridgeMappingCount(t, runtime, meta, 1)
			completionPulse := nextReplyDisplayPulse(t, sink)
			if completionPulse.network != "whatsapp" || completionPulse.connectionID != runtime.connectionID || completionPulse.generation != runtime.generation {
				t.Fatalf("source completion pulse has wrong scope: %+v", completionPulse)
			}
			response := readReplyDisplay(t, runtime, chat, sourceMessageID, nil, "")
			if response.Kind != "observed" || response.Event == nil || response.Event.Text == nil || *response.Event.Text != "producer fixture replyable text" || response.CanReply == nil || !*response.CanReply {
				t.Fatalf("post-mapping producer reply display: %+v", response)
			}
		})
	}
}

func assertUnmappedReplyDisplay(t *testing.T, runtime *Runtime, chat chatRef, sourceMessageID string) {
	t.Helper()
	response := readReplyDisplay(t, runtime, chat, sourceMessageID, nil, "")
	if response.Kind != "observed" || response.Event == nil || response.Event.Text == nil || *response.Event.Text != "producer fixture replyable text" || response.CanReply == nil || *response.CanReply {
		t.Fatalf("unmapped producer reply display: %+v", response)
	}
}

func assertBridgeMappingCount(t *testing.T, runtime *Runtime, message *database.Message, want int) {
	t.Helper()
	var count int
	err := runtime.db.QueryRowContext(context.Background(), `
		SELECT COUNT(*) FROM message
		WHERE bridge_id=? AND id=? AND room_id=? AND room_receiver=?
	`, runtime.bridge.ID, message.ID, message.Room.ID, message.Room.Receiver).Scan(&count)
	if err != nil || count != want {
		t.Fatalf("bridge message mapping count=%d, want %d (err=%v)", count, want, err)
	}
}
