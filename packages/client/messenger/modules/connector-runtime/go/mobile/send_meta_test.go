package mobile

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image/color"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	"go.mau.fi/mautrix-meta/pkg/instameow"
	"go.mau.fi/mautrix-meta/pkg/instameow/slidetypes"
	"go.mau.fi/mautrix-meta/pkg/messagix"
	"go.mau.fi/mautrix-meta/pkg/messagix/cookies"
	"go.mau.fi/mautrix-meta/pkg/messagix/httpclient"
	"go.mau.fi/mautrix-meta/pkg/messagix/socket"
	"go.mau.fi/mautrix-meta/pkg/messagix/types"
	"go.mau.fi/mautrix-meta/pkg/metaid"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"

	"telephone.computer/connector-runtime/localmatrix"
	devicesync "telephone.computer/connector-runtime/sync"
)

// Sending on Messenger and Instagram (M15). The runtime hands each send to the
// connector's own HandleMatrixMessage. A stand-in client (as M9's) replaces
// only the last step of that method: it runs mautrix-meta's own outgoing
// conversion (MsgConv.ToMeta and ToInstagram, including the upload of a photo
// to a stand-in upload server), records what that conversion produced, and
// answers with a message id instead of calling Meta. Not covered: Meta's
// sockets and APIs (ExecuteTasks, SendMessage, SendMedia), encrypted Messenger
// chats, and what Meta does with a message; the real account check is the
// milestone's.

const metaSelf = "100000000001"

// metaWire is one send as mautrix-meta's conversion put it.
type metaWire struct {
	OTID       string
	Text       string
	ReplyTo    string
	Attachment string
}

// uploadedFile is a file the stand-in upload server received.
type uploadedFile struct {
	Name, Type string
	Body       []byte
}

// metaSender stands in for one account's connection to Meta.
type metaSender struct {
	t       *testing.T
	runtime *Runtime
	source  metaSource
	login   *bridgev2.UserLogin
	server  *httptest.Server

	mu        sync.Mutex
	wires     []metaWire
	uploads   []uploadedFile
	failures  []error
	reactions []metaReaction
}

// metaReaction is one reaction, or with no emoji the taking back of one, as the
// connector's handler was asked for it (reactions_meta_test.go).
type metaReaction struct {
	MessageID networkid.MessageID
	Emoji     string
}

// react records a reaction handler call: the stand-in takes the place of the
// call to Meta, as accept does for a send.
func (sender *metaSender) react(messageID networkid.MessageID, emoji string) {
	sender.mu.Lock()
	defer sender.mu.Unlock()
	sender.reactions = append(sender.reactions, metaReaction{MessageID: messageID, Emoji: emoji})
}

func (sender *metaSender) reacted() []metaReaction {
	sender.mu.Lock()
	defer sender.mu.Unlock()
	return append([]metaReaction(nil), sender.reactions...)
}

// failNext makes the next sends answer with these errors, in order.
func (sender *metaSender) failNext(errs ...error) {
	sender.mu.Lock()
	defer sender.mu.Unlock()
	sender.failures = append(sender.failures, errs...)
}

func (sender *metaSender) sent() []metaWire {
	sender.mu.Lock()
	defer sender.mu.Unlock()
	return append([]metaWire(nil), sender.wires...)
}

func (sender *metaSender) uploaded() []uploadedFile {
	sender.mu.Lock()
	defer sender.mu.Unlock()
	return append([]uploadedFile(nil), sender.uploads...)
}

// serveUpload answers Meta's upload endpoint, as mercury does for a photo.
func (sender *metaSender) serveUpload(writer http.ResponseWriter, request *http.Request) {
	reader, err := request.MultipartReader()
	if err != nil {
		http.Error(writer, err.Error(), http.StatusBadRequest)
		return
	}
	for {
		part, err := reader.NextPart()
		if err != nil {
			break
		}
		if part.FormName() != "farr" {
			continue
		}
		body, _ := io.ReadAll(part)
		sender.mu.Lock()
		sender.uploads = append(sender.uploads, uploadedFile{Name: part.FileName(), Type: part.Header.Get("Content-Type"), Body: body})
		id := 9000 + len(sender.uploads)
		sender.mu.Unlock()
		fmt.Fprintf(writer, `for (;;);{"payload":{"metadata":[{"image_id":%d,"filename":%q,"filetype":"image/png","src":"x"}]}}`, id, part.FileName())
		return
	}
	http.Error(writer, "no file", http.StatusBadRequest)
}

// toStandIn sends the upload to the stand-in server, whatever its address.
type toStandIn struct{ server *httptest.Server }

func (transport toStandIn) RoundTrip(request *http.Request) (*http.Response, error) {
	target, _ := url.Parse(transport.server.URL)
	request = request.Clone(request.Context())
	request.URL.Scheme, request.URL.Host = target.Scheme, target.Host
	return http.DefaultTransport.RoundTrip(request)
}

// accept records one converted send and answers as Meta does, with the id of
// the message it made.
func (sender *metaSender) accept(wire metaWire) (*bridgev2.MatrixMessageResponse, error) {
	sender.mu.Lock()
	defer sender.mu.Unlock()
	if len(sender.failures) > 0 {
		err := sender.failures[0]
		sender.failures = sender.failures[1:]
		return nil, err
	}
	sender.wires = append(sender.wires, wire)
	return &bridgev2.MatrixMessageResponse{
		DB: &database.Message{
			ID:       metaid.MakeFBMessageID("mid.$sent" + strconv.Itoa(len(sender.wires))),
			SenderID: networkid.UserID(sender.login.ID), Timestamp: time.Now(),
		},
	}, nil
}

// messageID is the id the stand-in answered the n-th send with.
func messageID(n int) networkid.MessageID {
	return metaid.MakeFBMessageID("mid.$sent" + strconv.Itoa(n))
}

type sendingMessenger struct {
	*connector.MetaClient
	sender *metaSender
	web    *messagix.Client
}

func (client *sendingMessenger) HandleMatrixMessage(ctx context.Context, msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
	otid, _ := strconv.ParseInt(string(msg.InputTransactionID), 10, 64)
	tasks, err := client.Main.MsgConv.ToMeta(ctx, client.web, msg.Event, msg.Content, msg.ReplyTo, msg.ThreadRoot, otid, msg.OrigSender != nil, msg.Portal)
	if err != nil {
		return nil, fmt.Errorf("failed to convert message: %w", err)
	}
	task, ok := tasks[0].(*socket.SendMessageTask)
	if !ok {
		return nil, fmt.Errorf("unexpected task %T", tasks[0])
	}
	wire := metaWire{OTID: strconv.FormatInt(task.Otid, 10), Text: task.Text}
	if task.ReplyMetaData != nil {
		wire.ReplyTo = task.ReplyMetaData.ReplyMessageId
	}
	if len(task.AttachmentFBIds) == 1 {
		wire.Attachment = strconv.FormatInt(task.AttachmentFBIds[0], 10)
	}
	return client.sender.accept(wire)
}

func (client *sendingMessenger) HandleMatrixReaction(_ context.Context, msg *bridgev2.MatrixReaction) (*database.Reaction, error) {
	client.sender.react(msg.TargetMessage.ID, msg.PreHandleResp.Emoji)
	return &database.Reaction{}, nil
}

func (client *sendingMessenger) HandleMatrixReactionRemove(_ context.Context, msg *bridgev2.MatrixReactionRemove) error {
	client.sender.react(msg.TargetReaction.MessageID, "")
	return nil
}

type sendingInstagram struct {
	*igconnector.IGClient
	sender *metaSender
	web    *instameow.Client
}

func (client *sendingInstagram) HandleMatrixMessage(ctx context.Context, msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
	otid, _ := strconv.ParseInt(string(msg.InputTransactionID), 10, 64)
	converted, err := client.Main.MsgConv.ToInstagram(ctx, client.web, msg.Event, msg.Content, msg.ReplyTo, otid, msg.OrigSender != nil, msg.Portal)
	if err != nil {
		return nil, err
	}
	var wire metaWire
	var reply *string
	switch request := converted.(type) {
	case *slidetypes.SendTextRequest:
		wire.OTID, wire.Text, reply = request.OfflineThreadingID, request.Text.Value, request.ReplyToMessageID
	case *slidetypes.SendMediaRequest:
		wire.OTID, wire.Attachment, reply = request.OfflineThreadingID, request.AttachmentFBID, request.ReplyToMessageID
	default:
		return nil, fmt.Errorf("unexpected request %T", converted)
	}
	if reply != nil {
		wire.ReplyTo = *reply
	}
	return client.sender.accept(wire)
}

func (client *sendingInstagram) HandleMatrixReaction(_ context.Context, msg *bridgev2.MatrixReaction) (*database.Reaction, error) {
	client.sender.react(msg.TargetMessage.ID, msg.PreHandleResp.Emoji)
	return &database.Reaction{}, nil
}

func (client *sendingInstagram) HandleMatrixReactionRemove(_ context.Context, msg *bridgev2.MatrixReactionRemove) error {
	client.sender.react(msg.TargetReaction.MessageID, "")
	return nil
}

// newMetaSender opens a runtime with one linked, connected account whose
// connection is the stand-in, and a direct chat.
func newMetaSender(t *testing.T, source metaSource) (*metaSender, chatRef) {
	t.Helper()
	runtime, _ := openMetaRuntime(t, source.network)
	login := linkMetaLogin(t, runtime, source, metaSelf)
	sender := &metaSender{t: t, runtime: runtime, source: source, login: login}
	sender.server = httptest.NewServer(http.HandlerFunc(sender.serveUpload))
	t.Cleanup(sender.server.Close)
	logger := zerolog.Nop()
	switch client := login.Client.(type) {
	case *connector.MetaClient:
		web := messagix.NewClient(&cookies.Cookies{Platform: types.Facebook}, logger, &messagix.Config{})
		web.GetHTTP().HTTP.Transport = toStandIn{sender.server}
		login.Client = &sendingMessenger{MetaClient: client, sender: sender, web: web}
	case *igconnector.IGClient:
		web := instameow.NewClient(instameow.ClientParams{Cookies: &cookies.Cookies{Platform: types.Instagram}, Log: logger})
		web.GetHTTP().HTTP.Transport = toStandIn{sender.server}
		login.Client = &sendingInstagram{IGClient: client, sender: sender, web: web}
	default:
		t.Fatalf("unexpected %s client %T", source.network, login.Client)
	}
	sender.connect()
	return sender, chatRef{Network: source.network, AccountID: metaSelf, ConversationID: createMetaPortal(t, runtime, "200000000001")}
}

func (sender *metaSender) connect() {
	sender.login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnected})
	awaitConnection(sender.t, sender.runtime, metaSelf)
}

func (sender *metaSender) disconnect() {
	sender.login.BridgeState.Send(status.BridgeState{StateEvent: status.StateTransientDisconnect})
	deadline := time.Now().Add(5 * time.Second)
	for sender.runtime.metaOnline.isSynced(metaSelf) {
		if time.Now().After(deadline) {
			sender.t.Fatal("the account's state never reached the runtime")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// createMetaPortal makes a direct chat of the linked account, with the thread
// ids Instagram's conversion needs, and returns its id.
func createMetaPortal(t *testing.T, runtime *Runtime, portalID string) string {
	t.Helper()
	ctx := context.Background()
	key := networkid.PortalKey{ID: networkid.PortalID(portalID), Receiver: networkid.UserLoginID(metaSelf)}
	roomID := runtime.bridge.Matrix.GenerateDeterministicRoomID(key)
	if _, err := runtime.bridge.Matrix.BotIntent().CreateRoom(ctx, &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
		t.Fatal(err)
	}
	meta := runtime.bridge.Network.GetDBMetaTypes().Portal().(*metaid.PortalMetadata)
	meta.IGID, meta.IGThreadID = "340282366841710300949128000000000001", "340282366841710300949128000000000001"
	if err := runtime.bridge.DB.Portal.Insert(ctx, &database.Portal{BridgeID: runtime.bridge.ID, PortalKey: key, MXID: roomID,
		Name: "Mei", RoomType: database.RoomTypeDM, Metadata: meta}); err != nil {
		t.Fatal(err)
	}
	return portalID
}

// sendText sends one text under a command id and answers its record.
func (sender *metaSender) sendText(chat chatRef, commandID, text string, extra map[string]any) sendMessageResponse {
	sender.t.Helper()
	fields := map[string]any{"commandId": commandID, "text": text}
	for key, value := range extra {
		fields[key] = value
	}
	return callSend[sendMessageResponse](sender.t, sender.runtime, "sendMessage", sendRequest(sender.runtime, chat, fields))
}

func (sender *metaSender) sendFile(chat chatRef, commandID string, file map[string]any, extra map[string]any) sendMessageResponse {
	sender.t.Helper()
	fields := map[string]any{"commandId": commandID, "file": file}
	for key, value := range extra {
		fields[key] = value
	}
	return sendMessageResponse(callSend[sendAttachmentResponse](sender.t, sender.runtime, "sendAttachment", sendRequest(sender.runtime, chat, fields)))
}

func (sender *metaSender) outboxCount() int {
	var count int
	if err := sender.runtime.db.QueryRow(`SELECT count(*) FROM local_send_outbox`).Scan(&count); err != nil {
		sender.t.Fatal(err)
	}
	return count
}

func (sender *metaSender) outboxOTID(commandID string) string {
	var otid string
	if err := sender.runtime.db.QueryRow(`SELECT source_transaction_id FROM local_send_outbox WHERE command_id=?`, commandID).Scan(&otid); err != nil {
		sender.t.Fatal(err)
	}
	return otid
}

func (sender *metaSender) status(chat chatRef, commandID string) *sendRecord {
	sender.t.Helper()
	response := callSend[readSendStatusResponse](sender.t, sender.runtime, "readSendStatus", sendRequest(sender.runtime, chat, map[string]any{"commandId": commandID}))
	return response.Record
}

// echo delivers the account's own message back as the source does, with the
// conversion the source's own events get.
func (sender *metaSender) echo(chat chatRef, id networkid.MessageID, after time.Duration, convert metaConversion) {
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	sender.login.QueueRemoteEvent(&simplevent.Message[struct{}]{
		EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventMessage, PortalKey: key, Timestamp: time.Now().Add(after),
			Sender: bridgev2.EventSender{IsFromMe: true, Sender: networkid.UserID(sender.login.ID), SenderLogin: sender.login.ID}},
		ID: id,
		ConvertMessageFunc: func(ctx context.Context, portal *bridgev2.Portal, intent bridgev2.MatrixAPI, _ struct{}) (*bridgev2.ConvertedMessage, error) {
			return convert(ctx, portal, intent)
		},
	})
}

func textConversion(body string, replyTo networkid.MessageID) metaConversion {
	return func(context.Context, *bridgev2.Portal, bridgev2.MatrixAPI) (*bridgev2.ConvertedMessage, error) {
		converted := &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{
			Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText, Body: body}}}}
		if replyTo != "" {
			converted.ReplyTo = &networkid.MessageOptionalPartID{MessageID: replyTo}
		}
		return converted, nil
	}
}

// peerSays delivers a message from the other person and returns its id.
func (sender *metaSender) peerSays(chat chatRef, id string) networkid.MessageID {
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
	peer := metaid.MakeUserID(100000000002)
	messageID := metaid.MakeFBMessageID(id)
	sender.login.QueueRemoteEvent(&simplevent.Message[struct{}]{
		EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventMessage, PortalKey: key, Sender: bridgev2.EventSender{Sender: peer},
			Timestamp: time.Now().Add(-time.Minute)},
		ID: messageID,
		ConvertMessageFunc: func(ctx context.Context, portal *bridgev2.Portal, intent bridgev2.MatrixAPI, _ struct{}) (*bridgev2.ConvertedMessage, error) {
			return textConversion("are you coming?", "")(ctx, portal, intent)
		},
	})
	return messageID
}

func eachMetaSource(t *testing.T, check func(t *testing.T, sender *metaSender, chat chatRef)) {
	for _, source := range metaSources {
		t.Run(source.network, func(t *testing.T) {
			sender, chat := newMetaSender(t, source)
			check(t, sender, chat)
		})
	}
}

func TestMetaTextGoesThroughTheSourcesConversionAndItsEchoBindsByCommand(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		response := sender.sendText(chat, "text-1", "see you at 7", nil)
		if response.Outcome != "saved" || response.Record == nil || response.Record.Status != "source_confirmed" || response.Record.Echo != nil ||
			response.Record.Text == nil || *response.Record.Text != "see you at 7" {
			t.Fatalf("send = %+v", response)
		}
		wires := sender.sent()
		// The offline threading id the source dedupes on is the id the command was claimed under.
		if len(wires) != 1 || wires[0].Text != "see you at 7" || wires[0].ReplyTo != "" || wires[0].OTID != sender.outboxOTID("text-1") {
			t.Fatalf("the conversion produced %+v", wires)
		}
		// The same command id never sends twice.
		if again := sender.sendText(chat, "text-1", "see you at 7", nil); again.Outcome != "saved" || again.Record.Status != "source_confirmed" {
			t.Fatalf("replay = %+v", again)
		}
		if len(sender.sent()) != 1 || sender.outboxCount() != 1 {
			t.Fatalf("replay sent %d times, saved %d commands", len(sender.sent()), sender.outboxCount())
		}

		// The echo carries the id the source answered with; the record then names the message, not its text.
		sender.echo(chat, messageID(1), 0, textConversion("see you at 7", ""))
		bound := eventually(t, "the echo bound to the command", func() (*sendRecord, bool) {
			record := sender.status(chat, "text-1")
			return record, record.Echo != nil
		})
		if bound.Text != nil || bound.Removed || bound.Echo.MessageID != string(messageID(1)) {
			t.Fatalf("bound record = %+v", bound)
		}
		timeline := callNative[readTimelineResponse](t, sender.runtime, "readTimeline", nativeRequest(t, sender.runtime,
			map[string]any{"chatKey": localmatrix.ChatKey(chat.Network, chat.AccountID, chat.ConversationID), "limit": 10}))
		if len(timeline.Events) != 1 || timeline.Events[0].Text != "see you at 7" {
			t.Fatalf("timeline = %+v", timeline.Events)
		}
	})
}

func TestMetaEchoThatArrivesBeforeTheAnswerStillBinds(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		// The source's event for the message can come before the send call returns.
		sender.echo(chat, messageID(1), 0, textConversion("early", ""))
		timeline := func() int {
			return len(callNative[readTimelineResponse](t, sender.runtime, "readTimeline", nativeRequest(t, sender.runtime,
				map[string]any{"chatKey": localmatrix.ChatKey(chat.Network, chat.AccountID, chat.ConversationID), "limit": 10})).Events)
		}
		eventually(t, "the early echo", func() (bool, bool) { return true, timeline() == 1 })
		response := sender.sendText(chat, "early-1", "early", nil)
		if response.Outcome != "saved" || response.Record.Status != "source_confirmed" || response.Record.Echo == nil || response.Record.Text != nil ||
			response.Record.Echo.MessageID != string(messageID(1)) {
			t.Fatalf("send after its echo = %+v", response)
		}
	})
}

func TestMetaReplyNamesTheMessageThroughTheSourcesOwnConversion(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		peer := sender.peerSays(chat, "mid.$peer")
		// The bridge maps the message after the store has it, so the target can reply a moment later.
		target := eventually(t, "a reply target that can be replied to", func() (readReplyTargetResponse, bool) {
			response := callSend[readReplyTargetResponse](t, sender.runtime, "readReplyTarget", sendRequest(sender.runtime, chat, map[string]any{"messageId": string(peer)}))
			return response, response.Kind == "observed" && response.CanReply
		})
		if target.PartID == nil {
			t.Fatalf("reply target = %+v", target)
		}
		reply := map[string]any{"messageId": string(peer), "partId": *target.PartID}
		response := sender.sendText(chat, "reply-1", "yes, 5 minutes", map[string]any{"replyTo": reply})
		if response.Outcome != "saved" || response.Record.Status != "source_confirmed" || response.Record.ReplyTo == nil ||
			response.Record.ReplyTo.MessageID != string(peer) {
			t.Fatalf("reply = %+v", response)
		}
		wires := sender.sent()
		if len(wires) != 1 || wires[0].ReplyTo != "mid.$peer" || wires[0].Text != "yes, 5 minutes" {
			t.Fatalf("the conversion named %+v, want a reply to mid.$peer", wires)
		}

		sender.echo(chat, messageID(1), 0, textConversion("yes, 5 minutes", peer))
		eventually(t, "the reply's echo", func() (bool, bool) {
			record := sender.status(chat, "reply-1")
			return true, record.Echo != nil && record.ReplyTo == nil
		})

		// A reply to a message the phone does not hold is refused, and nothing is saved.
		missing := map[string]any{"messageId": "fb:mid.$unknown"}
		if refused := sender.sendText(chat, "reply-2", "hello?", map[string]any{"replyTo": missing}); refused.Outcome != "refused" || refused.Record != nil {
			t.Fatalf("reply to an unknown message = %+v", refused)
		}
		if sender.outboxCount() != 1 {
			t.Fatalf("a refused reply left %d commands", sender.outboxCount())
		}
	})
}

func TestMetaPhotoIsUploadedByTheSourcesOwnConversionAndItsEchoBinds(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		dir := t.TempDir()
		photo := drawPNG(t, color.RGBA{0xd9, 0x4f, 0x70, 0xff}, 64)
		path := filepath.Join(dir, "sunset.png")
		if err := os.WriteFile(path, photo, 0o600); err != nil {
			t.Fatal(err)
		}
		file := map[string]any{"kind": "image", "uri": fileURI(path), "name": "sunset.png", "mime": "image/png"}

		response := sender.sendFile(chat, "photo-1", file, nil)
		if response.Outcome != "saved" || response.Record.Status != "source_confirmed" || response.Record.Attachment == nil ||
			response.Record.Attachment.Kind != "image" || *response.Record.Attachment.Name != "sunset.png" {
			t.Fatalf("photo send = %+v", response)
		}
		uploads := sender.uploaded()
		if len(uploads) != 1 || uploads[0].Name != "sunset.png" || uploads[0].Type != "image/png" || string(uploads[0].Body) != string(photo) {
			t.Fatalf("the upload = %d files, first %+v", len(uploads), uploads)
		}
		wires := sender.sent()
		if len(wires) != 1 || wires[0].Attachment != "9001" || wires[0].OTID != sender.outboxOTID("photo-1") {
			t.Fatalf("the conversion produced %+v, want the uploaded file's id", wires)
		}

		// The source's echo of the photo is its own conversion of the sent file, and binds.
		cdn := startMetaCDN(t)
		sender.echo(chat, messageID(1), 0, sender.source.image(sender.runtime, sender.login, "mid.$sent1", cdn.put("sunset.png", photo)))
		bound := eventually(t, "the photo's echo", func() (*sendRecord, bool) {
			record := sender.status(chat, "photo-1")
			return record, record.Echo != nil
		})
		if bound.Text != nil || bound.Echo.MessageID != string(messageID(1)) {
			t.Fatalf("bound photo = %+v", bound)
		}
		timeline := callNative[readTimelineResponse](t, sender.runtime, "readTimeline", nativeRequest(t, sender.runtime,
			map[string]any{"chatKey": localmatrix.ChatKey(chat.Network, chat.AccountID, chat.ConversationID), "limit": 10}))
		if len(timeline.Events) != 1 || timeline.Events[0].Media == nil || timeline.Events[0].MediaKind == nil || *timeline.Events[0].MediaKind != "image" {
			t.Fatalf("timeline = %+v", timeline.Events)
		}
	})
}

func TestMessengerPhotoTakesACaptionAndInstagramRefusesIt(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		path := filepath.Join(t.TempDir(), "sunset.png")
		if err := os.WriteFile(path, drawPNG(t, color.RGBA{0x20, 0x4d, 0x75, 0xff}, 64), 0o600); err != nil {
			t.Fatal(err)
		}
		file := map[string]any{"kind": "image", "uri": fileURI(path), "name": "sunset.png", "mime": "image/png"}
		response := sender.sendFile(chat, "caption-1", file, map[string]any{"caption": "the view"})
		if sender.source.network == "instagram" {
			// Instagram's room features drop captions; the send is refused before anything is saved or uploaded.
			if response.Outcome != "refused" || response.Record != nil || sender.outboxCount() != 0 || len(sender.uploaded()) != 0 {
				t.Fatalf("captioned photo on Instagram = %+v (%d commands, %d uploads)", response, sender.outboxCount(), len(sender.uploaded()))
			}
			return
		}
		wires := sender.sent()
		if response.Outcome != "saved" || len(wires) != 1 || wires[0].Text != "the view" || wires[0].Attachment == "" {
			t.Fatalf("captioned photo on Messenger = %+v, wire %+v", response, wires)
		}
	})
}

func TestMetaRoomFeaturesRefuseWhatTheNetworkDoesNotTake(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		// Meta takes no location, as mautrix-meta's room features say.
		place := callSend[sendAttachmentResponse](t, sender.runtime, "sendAttachment", sendRequest(sender.runtime, chat,
			map[string]any{"commandId": "place-1", "location": map[string]any{"latitudeE6": 3139003, "longitudeE6": 101686855}}))
		if place.Outcome != "refused" || place.Record != nil {
			t.Fatalf("location = %+v", place)
		}
		// Instagram takes no document; Messenger does.
		path := filepath.Join(t.TempDir(), "notes.txt")
		if err := os.WriteFile(path, []byte("notes"), 0o600); err != nil {
			t.Fatal(err)
		}
		document := sender.sendFile(chat, "file-1", map[string]any{"kind": "file", "uri": fileURI(path), "name": "notes.txt", "mime": "text/plain"}, nil)
		if sender.source.network == "instagram" && (document.Outcome != "refused" || document.Record != nil) {
			t.Fatalf("file on Instagram = %+v", document)
		}
		if sender.source.network == "facebook_messenger" && document.Outcome != "saved" {
			t.Fatalf("file on Messenger = %+v", document)
		}
		// Instagram's text bound is 1000 characters; Messenger's is 20000.
		// The bound counts characters, not bytes: Instagram's text is three bytes a character here.
		limit, character := 20000, "a"
		if sender.source.network == "instagram" {
			limit, character = 1000, "あ"
		}
		if over := sender.sendText(chat, "long-1", strings.Repeat(character, limit+1), nil); over.Outcome != "refused" || over.Record != nil {
			t.Fatalf("text of %d characters = %+v", limit+1, over)
		}
		if within := sender.sendText(chat, "long-2", strings.Repeat(character, limit), nil); within.Outcome != "saved" || within.Record.Status != "source_confirmed" {
			t.Fatalf("text of %d characters = %+v", limit, within)
		}
	})
}

func TestMetaSendWaitsForAConnectedAccountAndNeverSavesUntilItCan(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		sender.disconnect()
		waiting := sender.sendText(chat, "wait-1", "are you there", nil)
		if waiting.Outcome != "unavailable" || waiting.Record != nil || sender.outboxCount() != 0 || len(sender.sent()) != 0 {
			t.Fatalf("send while disconnected = %+v (%d commands)", waiting, sender.outboxCount())
		}
		sender.connect()
		// The same command, sent again once the account is back.
		if sent := sender.sendText(chat, "wait-1", "are you there", nil); sent.Outcome != "saved" || sent.Record.Status != "source_confirmed" || len(sender.sent()) != 1 {
			t.Fatalf("send after reconnecting = %+v", sent)
		}
	})
}

func TestMetaSendFailuresAreRecordedAndTheAccountPolicyApplies(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		// Upload never reached Meta: the message was not sent, and the person can send again.
		sender.failNext(fmt.Errorf("failed to convert message: %w", bridgev2.ErrMediaReuploadFailed))
		if failed := sender.sendText(chat, "fail-1", "one", nil); failed.Outcome != "saved" || failed.Record.Status != "retryable_failure" {
			t.Fatalf("a failure before the send = %+v", failed)
		}
		// A send that cannot be made at all is permanent.
		sender.failNext(bridgev2.ErrNotLoggedIn)
		if failed := sender.sendText(chat, "fail-2", "two", nil); failed.Outcome != "saved" || failed.Record.Status != "permanent_failure" {
			t.Fatalf("a logged-out account = %+v", failed)
		}
		// A timeout while Meta was working may have been delivered: unknown, and never sent again.
		sender.failNext(context.DeadlineExceeded)
		unknown := sender.sendText(chat, "fail-3", "three", nil)
		if unknown.Outcome != "saved" || unknown.Record.Status != "outcome_unknown" || !unknown.Record.DispatchStarted {
			t.Fatalf("a timeout = %+v", unknown)
		}
		if again := sender.sendText(chat, "fail-3", "three", nil); again.Record.Status != "outcome_unknown" || len(sender.sent()) != 0 {
			t.Fatalf("replay of an unknown send = %+v, sent %d", again, len(sender.sent()))
		}

		// Meta rate-limiting an account is the platform policy's: the send is a failure, the
		// account waits, and the next send is held back with nothing saved (M12).
		sender.failNext(fmt.Errorf("failed to send: %w", httpclient.ErrRateLimited))
		if limited := sender.sendText(chat, "limit-1", "four", nil); limited.Record == nil || limited.Record.Status != "retryable_failure" {
			t.Fatalf("a rate-limited send = %+v", limited)
		}
		account := callNative[accountStatus](t, sender.runtime, "readAccountStatus", nativeRequest(t, sender.runtime, map[string]any{"accountId": chat.AccountID}))
		if account.State != "waiting" || account.Reason == nil || *account.Reason != "rate_limited" {
			t.Fatalf("account after a rate limit = %+v", account)
		}
		before := sender.outboxCount()
		if held := sender.sendText(chat, "limit-2", "five", nil); held.Outcome != "unavailable" || held.Record != nil || sender.outboxCount() != before {
			t.Fatalf("a send while the account waits = %+v", held)
		}
	})
}

func TestMetaSendGateHoldsSendsToDifferentChatsApart(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		// The gate is the platform policy's (M12), unchanged: a second chat's send waits for the spacing.
		clock := newTestClock()
		sender.runtime.policy.clock, sender.runtime.gate.clock = clock, clock
		other := chatRef{Network: chat.Network, AccountID: chat.AccountID, ConversationID: createMetaPortal(t, sender.runtime, "200000000002")}
		if first := sender.sendText(chat, "gate-1", "one", nil); first.Record == nil || first.Record.Status != "source_confirmed" {
			t.Fatalf("first send = %+v", first)
		}
		done := make(chan sendMessageResponse, 1)
		go func() { done <- sender.sendText(other, "gate-2", "two", nil) }()
		eventually(t, "the second send waiting for the spacing", func() (bool, bool) { return true, clock.waitingUnder(sendQueueWait) == 1 })
		if len(sender.sent()) != 1 {
			t.Fatalf("a send to another chat went through without the spacing: %d sent", len(sender.sent()))
		}
		clock.advance(sendSpacing)
		select {
		case second := <-done:
			if second.Record == nil || second.Record.Status != "source_confirmed" {
				t.Fatalf("second send = %+v", second)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("the second send never went after the spacing")
		}
	})
}

func TestSendCapabilityFollowsEachNetworksRoomFeatures(t *testing.T) {
	want := map[string][]string{
		"facebook_messenger": {"image", "video", "audio", "file"},
		"instagram":          {"image", "video", "audio"},
	}
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		capability := callNative[readSendCapabilityResponse](t, sender.runtime, "readSendCapability", sendRequest(sender.runtime, chat, nil))
		if !capability.CanSend || !capability.CanReply || strings.Join(capability.AttachmentKinds, ",") != strings.Join(want[sender.source.network], ",") {
			t.Fatalf("capability = %+v, want kinds %v", capability, want[sender.source.network])
		}
		// A chat the bridge made no room for takes nothing; an account this phone does not hold is an error.
		unknown := chatRef{Network: chat.Network, AccountID: chat.AccountID, ConversationID: "200999999999"}
		if none := callNative[readSendCapabilityResponse](t, sender.runtime, "readSendCapability", sendRequest(sender.runtime, unknown, nil)); none.CanSend || none.CanReply || len(none.AttachmentKinds) != 0 {
			t.Fatalf("capability of an unknown chat = %+v", none)
		}
		foreign := chatRef{Network: chat.Network, AccountID: "100000000099", ConversationID: chat.ConversationID}
		if _, err := sender.runtime.Call("readSendCapability", sendRequest(sender.runtime, foreign, nil)); err == nil {
			t.Fatal("capability of an account this phone does not hold was answered")
		}
		// It does not depend on the connection: a disconnected account keeps its capability, and the send waits.
		sender.disconnect()
		if offline := callNative[readSendCapabilityResponse](t, sender.runtime, "readSendCapability", sendRequest(sender.runtime, chat, nil)); !offline.CanSend {
			t.Fatalf("capability while disconnected = %+v", offline)
		}
	})
}

func TestMetaTextSendLogKeepsOnlyTheOutcome(t *testing.T) {
	var out bytes.Buffer
	log := devicesync.JSONLog(&out)
	secret := "my landlord owes me money"
	confirmed := localmatrix.SendView{Record: localmatrix.SendOutboxRecord{
		Command: localmatrix.SendCommand{Network: "instagram", Text: secret}, Status: localmatrix.SendSourceConfirmed,
	}}
	logMetaSend(log, confirmed, nil, time.Now())
	logMetaSend(log, localmatrix.SendView{}, errors.Join(errSendUnavailable, errors.New("account is not connected")), time.Now())
	logMetaSend(log, localmatrix.SendView{}, refused("message exceeds the chat's length"), time.Now())
	logMetaSend(log, localmatrix.SendView{}, errors.New("failed to send "+secret), time.Now())
	if strings.Contains(out.String(), "landlord") || len(strings.Split(strings.TrimSpace(out.String()), "\n")) != 4 {
		t.Fatalf("send log = %q", out.String())
	}
	for _, want := range []string{`"status":"source_confirmed"`, `"status":"unavailable"`, `"status":"refused"`, `"status":"error"`, `"event":"send.meta"`, `"kind":"text"`, `"durationMs"`} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log lacks %s: %s", want, out.String())
		}
	}
}
