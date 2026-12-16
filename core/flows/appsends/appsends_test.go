package appsends_test

import (
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay"
	"telephone.computer/core/replay/player"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

// user is the account the fake's phone pairs the core to.
const user = "15550000001"

// What the user sends from the app reaches WhatsApp as the recording's client sent it: the app-sends case replays line
// by line through the core's API, over mautrix-whatsapp and the fake. The core links as the recording's device of the
// account, the account's phone sends a text to its own chat, which opens the chat in the app as WhatsApp opens it, and
// the app goes to the background, so the case begins at the next connection, as the recording does, when the app
// comes back. Each send is the app's Send or SendAttachment, a reaction its React and the reaction's removal its
// Unreact: what the phone opens of each equals its line field for field, but for what clearSendFields and the replay's
// own message ids leave out, and the send is then a row of the timeline, from the user, sent, quoting what it replies
// to, with no echo of it. Each receipt comes back as the server relays it. A media send is a file the app sends as
// its line records it but for the file's bytes (writeSentFile). app-send-audio is one audio message, replayed the same
// way.
func TestWhatTheAppSendsReachesWhatsAppAsRecorded(t *testing.T) {
	for _, name := range []string{"app-sends", "app-send-audio"} {
		t.Run(name, func(t *testing.T) {
			entries := phone.ReadRecordedCase(t, name)
			synctest.Test(t, func(t *testing.T) {
				played := startAppSends(t, entries)
				for _, entry := range entries {
					played.serve(entry)
				}
				if sent := played.server.ListSends(); len(sent) > 0 {
					t.Errorf("the connector sent %d messages no line records", len(sent))
				}
				if rows := app.ReadTimeline(t, played.core.Services.Chat, played.chat); len(rows) != played.rows {
					t.Errorf("the chat ends with %d rows, want the opener and %d sends", len(rows), played.rows-1)
				}
			})
		})
	}
}

func findFirstSend(t *testing.T, entries []replay.RecordingEntry) *replay.SendResult {
	for _, entry := range entries {
		if send, ok := entry.Decoded.(*replay.SendResult); ok {
			return send
		}
	}
	t.Fatal("the case holds no send")
	return nil
}

// appSends serves a case's lines to the core through its API, and checks what each makes the phone open.
type appSends struct {
	t      *testing.T
	server *phone.Server
	core   *core.Core
	// companion is the core's device of the account, to which the server relays a receipt.
	companion types.JID
	// dir is the data directory Start named, where the app writes a file it sends.
	dir string
	// chat is the key of the account's own chat, where the case sends.
	chat string
	// network is the network's id in a chat's key, and own the account's own chat, which its phone writes in.
	network string
	own     types.JID
	ids     map[types.MessageID]types.MessageID // each recorded send's id, to the replay's
	keys    map[types.MessageID]string          // each recorded send's id, to its timeline row's key
	last    types.MessageID                     // the last served send's recorded id
	rows    int                                 // the chat's rows: the opener's and each served send's
	// unnamed is the replay's id of the last send whose line records none: a reaction, or its removal.
	unnamed types.MessageID
}

// startAppSends starts the core and brings the app to the foreground, as the app does at launch, links it by pairing
// code as the recording's device of the account, has the account's phone open its own chat, which the case's first
// send goes to, and sends the app to the background, which disconnects the account, for the case to begin at the next
// connection. The core then running closes as t's bubble ends.
func startAppSends(t *testing.T, entries []replay.RecordingEntry) *appSends {
	server := phone.New(t)
	handset := server.AddPhoneWithLID(user, phone.FindRecordedCompanion(t, entries))
	played := &appSends{t: t, server: server, companion: handset.FindCompanion(), dir: t.TempDir(),
		ids: map[types.MessageID]types.MessageID{}, keys: map[types.MessageID]string{}, rows: 1}
	network := whatsapp.New()
	c := played.startCore(network)
	if _, err := c.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
		t.Fatal(err)
	}
	app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
	synctest.Wait()
	own := findFirstSend(t, entries).Response.Chat
	if err := server.ServePhoneMessage(handset.FindCompanion(), buildOpener(own)); err != nil {
		t.Fatalf("the phone's text to its own chat: %v", err)
	}
	synctest.Wait()
	played.network, played.own = network.Connector.GetName().NetworkID, own
	played.chat = canon.FormatChatKey(played.network, user, string(waid.MakePortalID(own)))
	if rows := app.ReadTimeline(t, c.Services.Chat, played.chat); len(rows) != 1 {
		t.Fatalf("the account's own chat shows %d rows; want the phone's one text", len(rows))
	}
	// With no deadline the core disconnects at once.
	if _, err := c.Services.Lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	if sent := server.ListSends(); len(sent) > 0 {
		t.Fatalf("linking sent %d messages", len(sent))
	}
	return played
}

// startCore starts a core of network over the case's data directory, dialling the fake, as the app starts one at
// launch, and makes it the core the case serves. The core serving as t's bubble ends closes then; one replaced before
// is its replacer's to close.
func (a *appSends) startCore(network *bridge.Network) *core.Core {
	c := launch.StartCore(a.t, network, a.server, a.dir)
	if a.core == nil {
		a.t.Cleanup(func() {
			if err := a.core.Close(); err != nil {
				a.t.Error(err)
			}
			// Settle bridge goroutines that may still touch the core's files before TempDir removes them.
			synctest.Wait()
		})
	}
	a.core = c
	return c
}

// buildOpener returns a text the account's phone sends to its own chat, own, by the account's LID: what opens the
// chat in the app before the case, as a chat WhatsApp names opens with its first message.
func buildOpener(own types.JID) *events.Message {
	text := &waE2E.Message{Conversation: proto.String(sink.Sentinel)}
	return &events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: own, Sender: own,
		IsFromMe: true, RecipientAlt: types.NewJID(user, types.DefaultUserServer)}, ID: "3EB0000000000000000001",
		Type: "text", Timestamp: time.Now()}, Message: text, RawMessage: &waE2E.Message{
		DeviceSentMessage: &waE2E.DeviceSentMessage{DestinationJID: proto.String(own.String()), Message: text}}}
}

// serve does what makes the core, or the fake, do what entry recorded, then checks it did. A kind it cannot serve
// fails, named.
func (a *appSends) serve(entry replay.RecordingEntry) {
	switch line := entry.Decoded.(type) {
	case *events.Connected:
		// The app comes back to the foreground, and the core connects again.
		if _, err := a.core.Services.Lifecycle.Foreground(a.t.Context(), &corev1.ForegroundRequest{}); err != nil {
			a.t.Fatalf("line %d: %v", entry.Seq, err)
		}
		synctest.Wait()
	case *events.OfflineSyncCompleted:
		// The fake's greeting as the connection opens ends with it: nothing to serve.
	case *events.Receipt:
		a.serveReceipt(entry, line)
	case *replay.SendResult:
		a.send(entry, line)
	case *replay.MatrixResult:
		a.react(entry, line)
	default:
		a.t.Fatalf("line %d: the fake cannot serve a %s %s", entry.Seq, entry.Kind, entry.Type)
	}
}

// serveReceipt has the fake relay line, about the replay's messages, to the core's device. A receipt is the one line
// that names a reaction's id, so an id no send line recorded is the last send whose line records none.
func (a *appSends) serveReceipt(entry replay.RecordingEntry, line *events.Receipt) {
	mapped := *line
	mapped.MessageIDs = make([]types.MessageID, len(line.MessageIDs))
	for i, recorded := range line.MessageIDs {
		replayed, ok := a.ids[recorded]
		if !ok && a.unnamed != "" {
			replayed, a.ids[recorded], a.unnamed = a.unnamed, a.unnamed, ""
		} else if !ok {
			a.t.Fatalf("line %d: a receipt about a message no line sent", entry.Seq)
		}
		mapped.MessageIDs[i] = replayed
	}
	if err := a.server.ServeReceipt(a.companion, &mapped); err != nil {
		a.t.Fatalf("line %d: %v", entry.Seq, err)
	}
	synctest.Wait()
}

// send has the app send the line's message, and checks what the phone opened and the row the send is.
func (a *appSends) send(entry replay.RecordingEntry, line *replay.SendResult) {
	if line.Error != "" {
		a.t.Fatalf("line %d: the fake cannot refuse a send yet", entry.Seq)
	}
	var replyTo string
	if quoted := line.Message.GetExtendedTextMessage().GetContextInfo().GetStanzaID(); quoted != "" {
		var ok bool
		if replyTo, ok = a.keys[quoted]; !ok {
			a.t.Fatalf("line %d: a reply to a message no line sent", entry.Seq)
		}
	}
	a.server.AnswerSend(line.Response.Timestamp)
	key := a.sendFromApp(entry, line.Message, replyTo)
	synctest.Wait()
	sent := a.findSentOne(entry)
	a.ids[line.Response.ID] = sent.ID
	if want, got := clearSendFields(line.Message, a.ids), clearSendFields(sent.Message, nil); sent.To != line.To ||
		!proto.Equal(want, got) {
		a.t.Errorf("line %d: the connector sent %v to %s, want %v to %s", entry.Seq, got, sent.To, want, line.To)
	}
	if want, got := clearUpload(proto.CloneOf(line.Message)), clearUpload(proto.CloneOf(sent.Message)); got != want {
		a.t.Errorf("line %d: the connector sent a thumbnail %t, want %t", entry.Seq, got, want)
	}
	a.keys[line.Response.ID] = key
	a.checkSentRow(entry, key, replyTo != "")
	a.last = line.Response.ID
}

// sendFromApp sends message as the app does, through Send, or SendAttachment for a file, replying to the row replyTo
// names, or to none for "", and returns the key of the row the core answers.
func (a *appSends) sendFromApp(entry replay.RecordingEntry, message *waE2E.Message, replyTo string) string {
	ctx := a.t.Context()
	if file := writeSentFile(a.t, a.dir, message); file != nil {
		file.ChatKey, file.ReplyToKey = a.chat, replyTo
		sent, err := a.core.Services.Chat.SendAttachment(ctx, file)
		if err != nil || sent.GetQueued() == nil {
			a.t.Fatalf("line %d: SendAttachment = %v, %v; want it queued", entry.Seq, sent, err)
		}
		return sent.GetQueued().GetKey()
	}
	sent, err := a.core.Services.Chat.Send(ctx, &corev1.SendRequest{ChatKey: a.chat, ReplyToKey: replyTo,
		Text: message.GetConversation() + message.GetExtendedTextMessage().GetText()})
	if err != nil || sent.GetQueued() == nil {
		a.t.Fatalf("line %d: Send = %v, %v; want it queued", entry.Seq, sent, err)
	}
	return sent.GetQueued().GetKey()
}

// checkSentRow checks the timeline once the network acknowledged the send whose row key names: the row is the user's,
// sent, and quotes a message if it replies to one, and the chat shows no row but the opener and the served sends, so
// no echo of a send: WhatsApp echoes none to the device that sent it.
func (a *appSends) checkSentRow(entry replay.RecordingEntry, key string, replies bool) {
	rows := app.ReadTimeline(a.t, a.core.Services.Chat, a.chat)
	a.rows++
	if len(rows) != a.rows {
		a.t.Errorf("line %d: the chat shows %d rows after %d sends", entry.Seq, len(rows), a.rows-1)
	}
	for _, row := range rows {
		if row.GetKey() != key {
			continue
		}
		if !row.GetFromMe() || row.GetStatus() != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			a.t.Errorf("line %d: the send's row is from me %t, %s; want from me, sent", entry.Seq, row.GetFromMe(),
				row.GetStatus())
		}
		if quoted := row.GetQuote().GetMessage() != nil; quoted != replies {
			a.t.Errorf("line %d: the send's row quotes a message: %t; want %t", entry.Seq, quoted, replies)
		}
		return
	}
	a.t.Errorf("line %d: the chat shows no row of the send", entry.Seq)
}

// react has the app do what a MatrixResult line names, which the case recorded no more of: React to the last served
// send, or Unreact the app's reaction to it. The core answers as the line says, and the account's phone opens the
// reaction the connector sent, or its removal: a removal reaches the phone only once the core found the user's
// reaction's row, keyed as WhatsApp keys it.
func (a *appSends) react(entry replay.RecordingEntry, line *replay.MatrixResult) {
	const reacted = "👍"
	ctx := a.t.Context()
	key := a.keys[a.last]
	var emoji string
	var err error
	switch line.Event {
	case "matrixreaction":
		emoji = reacted
		var done *corev1.ReactResponse
		done, err = a.core.Services.Message.React(ctx, &corev1.ReactRequest{MessageKey: key, Emoji: emoji})
		if err == nil && done.GetQueued() == nil {
			a.t.Errorf("line %d: React = %v; want it queued", entry.Seq, done)
		}
	case "matrixreactionremove":
		_, err = a.core.Services.Message.Unreact(ctx, &corev1.UnreactRequest{MessageKey: key, Emoji: reacted})
	default:
		a.t.Fatalf("line %d: the fake cannot serve a Matrix %s", entry.Seq, line.Event)
	}
	synctest.Wait()
	if replay.ClassifyError(err) != line.Error {
		a.t.Errorf("line %d: the core answered %q, want %q", entry.Seq, replay.ClassifyError(err), line.Error)
	}
	sent := a.findSentOne(entry)
	a.unnamed = sent.ID
	reaction := sent.Message.GetReactionMessage()
	if sent.Type != "reaction" || reaction.GetText() != emoji || reaction.GetKey().GetID() != a.ids[a.last] {
		a.t.Errorf("line %d: the connector sent a %s %q to %s, want a reaction %q to the last send", entry.Seq,
			sent.Type, reaction.GetText(), reaction.GetKey().GetID(), emoji)
	}
}

func (a *appSends) findSentOne(entry replay.RecordingEntry) player.Send {
	sent := a.server.ListSends()
	if len(sent) != 1 || sent[0].Message == nil {
		a.t.Fatalf("line %d: the connector sent %d messages the phone opened, want 1", entry.Seq, len(sent))
	}
	return sent[0]
}

// clearSendFields returns a copy of a sent message with what its comparison leaves out cleared, and the ids it names
// mapped through ids, unless nil. Left out: the message secret, key material whatsmeow draws for each send, which no
// recording keeps; and a media message's uploadFields.
func clearSendFields(message *waE2E.Message, ids map[types.MessageID]types.MessageID) *waE2E.Message {
	copied := proto.CloneOf(message)
	clearUpload(copied)
	if context := copied.GetMessageContextInfo(); context != nil {
		context.MessageSecret = nil
	}
	if context := copied.GetExtendedTextMessage().GetContextInfo(); context.GetStanzaID() != "" && ids != nil {
		context.StanzaID = proto.String(ids[context.GetStanzaID()])
	}
	return copied
}
