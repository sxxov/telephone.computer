package whatsapp

import (
	"bytes"
	"database/sql"
	"reflect"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/replay"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// mautrix-whatsapp, under bridgev2 and the core's Matrix side, is the fake's client and replays app-sends line by line.
// The case's companion links by pairing code, as the recording's device of the account, and the case begins at the
// account's next connection, as the recording does. Each app send reaches the connector as the outbox queues it: a
// pending row, then its message event. The connector sends it through whatsmeow; the fake acknowledges it at its
// recorded time, and the account's phone opens it; the send's row is then the one row of its message, sent, replying
// as it did, with no echo of it (checkSentRow). Each receipt comes back as the server relays it. Each send equals
// its line field for field, and so does each event the client dispatches, but for what clearSendFields and
// phone.Compare leave out, with the line's message ids mapped to the replay's (the client draws each id). A
// media send is a file the app sends as its line records it but for the file's bytes (stageSentFile).
// app-send-audio is one audio message, replayed the same way.
func TestTheConnectorReplaysAppSendsAgainstTheFake(t *testing.T) {
	for _, name := range []string{"app-sends", "app-send-audio"} {
		t.Run(name, func(t *testing.T) { replayAppSends(t, readRecordedCase(t, name)) })
	}
}

// replayAppSends replays a case of app sends, as TestTheConnectorReplaysAppSendsAgainstTheFake says.
func replayAppSends(t *testing.T, entries []replay.RecordingEntry) {
	synctest.Test(t, func(t *testing.T) {
		played := linkAppSends(t, entries)
		for _, entry := range entries {
			played.serve(entry)
		}
		for _, extra := range played.seen.TakeRest() {
			t.Errorf("the client dispatched a %T no line records", extra)
		}
		if sent := played.server.ListSends(); len(sent) > 0 {
			t.Errorf("the connector sent %d messages no line records", len(sent))
		}
		if rows := readChatParts(t, played.started, played.chat); len(rows) != played.rows {
			t.Errorf("the chat ends with %d rows after %d sends", len(rows), played.rows)
		}
		if errs := played.started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
	})
}

// linkAppSends links a companion by pairing code, as the recording's device of the account, in t's bubble, opens the
// account's own chat, which the case's first send goes to, and disconnects, for the case to begin at the account's next
// connection.
func linkAppSends(t *testing.T, entries []replay.RecordingEntry) *appSends {
	server := phone.New(t)
	handset := server.AddPhoneWithLID(user, findRecordedCompanion(t, entries))
	started := startBridge(t, server)
	u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	process, err := started.network.CreateLogin(t.Context(), u, connector.LoginFlowIDPhone)
	if err != nil {
		t.Fatal(err)
	}
	step := linkByCode(nil)(t, process, handset)
	synctest.Wait()
	played := &appSends{t: t, server: server, started: started, account: step.CompleteParams.UserLogin,
		ids: map[types.MessageID]types.MessageID{}, messages: map[types.MessageID]*database.Message{}}
	played.openOwnChat(findFirstSend(t, entries).Response.Chat)
	client := played.account.Client.(*connector.WhatsAppClient)
	client.Disconnect()
	synctest.Wait()
	if sent := server.ListSends(); len(sent) > 0 {
		t.Fatalf("linking sent %d messages", len(sent))
	}
	played.client, played.seen = client, phone.WatchDispatched(client.Client)
	return played
}

func readRecordedCase(t *testing.T, name string) []replay.RecordingEntry {
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", name)))
	if err != nil {
		t.Fatal(err)
	}
	return entries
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

// findRecordedCompanion returns the recording client's own LID, with its device, as its first send names it.
func findRecordedCompanion(t *testing.T, entries []replay.RecordingEntry) types.JID {
	if sender := findFirstSend(t, entries).Response.Sender; sender.Server == types.HiddenUserServer {
		return sender
	}
	t.Fatal("the case's first send is not by the client's LID")
	return types.EmptyJID
}

// appSends serves a case's lines to the connector's account and takes what each makes it do.
type appSends struct {
	t        *testing.T
	server   *phone.Server
	started  started
	account  *bridgev2.UserLogin
	client   *connector.WhatsAppClient
	seen     *phone.Dispatched
	portal   *bridgev2.Portal
	chat     int64                                 // the core's chat of the portal
	ids      map[types.MessageID]types.MessageID   // each recorded send's id, to the replay's
	messages map[types.MessageID]*database.Message // each recorded send's id, to bridgev2's message of it
	last     types.MessageID                       // the last served send's recorded id
	rows     int                                   // the served sends, each one row of the core's chat
	unnamed  types.MessageID                       // the replay's id of the last send whose line records none
}

func (a *appSends) openOwnChat(chat types.JID) {
	a.portal, a.chat = openChat(a.t, a.started, a.account, chat)
}

// openChat makes the portal of the account's chat, as bridgev2 makes one for a chat the user opens, and finds the
// core's chat the Matrix side made of it, by its id.
func openChat(t *testing.T, started started, account *bridgev2.UserLogin, chat types.JID) (*bridgev2.Portal, int64) {
	ctx := t.Context()
	portal, err := started.br.GetPortalByKey(ctx, networkid.PortalKey{ID: waid.MakePortalID(chat),
		Receiver: account.ID})
	if err == nil {
		err = portal.CreateMatrixRoom(ctx, account, nil)
	}
	if err != nil {
		t.Fatalf("opening the chat: %v", err)
	}
	return portal, findChatID(t, started, account, chat)
}

// findChatID returns the id of the core's chat of the account's chat.
func findChatID(t *testing.T, started started, account *bridgev2.UserLogin, chat types.JID) int64 {
	var row coredb.Chat
	if err := started.store.Read(t.Context(), func(q *coredb.Queries) error {
		var err error
		row, err = q.LoadChat(t.Context(), canon.FormatChatKey(started.network.GetName().NetworkID, string(account.ID),
			string(waid.MakePortalID(chat))))
		return err
	}); err != nil {
		t.Fatalf("finding the core's chat: %v", err)
	}
	return row.ID
}

// serve does what makes the connector, or its client, do what entry recorded, then checks it did. A kind it cannot
// serve fails, named.
func (a *appSends) serve(entry replay.RecordingEntry) {
	switch line := entry.Decoded.(type) {
	case *events.Connected:
		// As bridgev2 starts an account: its socket lives until the bridge stops, not until t's context ends just
		// before the bridge's cleanup, when a socket closing on its own races whatsmeow's disconnect.
		a.client.Connect(a.account.Log.WithContext(a.started.br.BackgroundCtx))
		a.takeDispatched(entry, line)
	case *events.OfflineSyncCompleted:
		// The greeting before it ends with the offline sync.
		a.takeDispatched(entry, line)
	case *events.Receipt:
		a.dispatchReceipt(entry, line)
	case *replay.SendResult:
		a.send(entry, line)
	case *replay.MatrixResult:
		a.sendFromApp(entry, line)
	default:
		a.t.Fatalf("line %d: the fake cannot serve a %s %s", entry.Seq, entry.Kind, entry.Type)
	}
}

func (a *appSends) takeDispatched(entry replay.RecordingEntry, want any) {
	event, err := a.seen.Take(want)
	if err != nil {
		a.t.Fatalf("line %d: %v", entry.Seq, err)
	}
	if err := phone.CompareDispatched(event, want); err != nil {
		a.t.Errorf("line %d: %v", entry.Seq, err)
	}
}

// dispatchReceipt has the fake relay line, about the replay's messages, and the client dispatch it. A receipt is the
// one line that names a reaction's id, so an id no send line recorded is the last send whose line records none.
func (a *appSends) dispatchReceipt(entry replay.RecordingEntry, line *events.Receipt) {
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
	if err := a.server.ServeReceipt(a.client.Client.Store.GetJID(), &mapped); err != nil {
		a.t.Fatalf("line %d: %v", entry.Seq, err)
	}
	a.takeDispatched(entry, &mapped)
}

// send has the app send the line's message, as the outbox will, and checks what the connector sent and what it kept.
func (a *appSends) send(entry replay.RecordingEntry, line *replay.SendResult) {
	if line.Error != "" {
		a.t.Fatalf("line %d: the fake cannot refuse a send yet", entry.Seq)
	}
	text := bridge.OutboxText{Body: line.Message.GetConversation() + line.Message.GetExtendedTextMessage().GetText(),
		At: time.Now()}
	if file, caption := stageSentFile(a.t, a.started.media, line.Message); file != nil {
		text.Body, text.File = caption, file
	}
	var target *database.Message
	if quoted := line.Message.GetExtendedTextMessage().GetContextInfo().GetStanzaID(); quoted != "" {
		var ok bool
		if target, ok = a.messages[quoted]; !ok {
			a.t.Fatalf("line %d: a reply to a message no line sent", entry.Seq)
		}
		text.ReplyTo = formatOutboxPart(target)
	}
	a.server.AnswerSend(line.Response.Timestamp)
	rowid, err := a.started.matrix.SendViaOutbox(a.t.Context(), a.chat, text)
	synctest.Wait()
	if err != nil {
		a.t.Fatalf("line %d: bridgev2 took no send: %v", entry.Seq, err)
	}
	sent := a.findSentOne(entry)
	a.ids[line.Response.ID] = sent.ID
	if want, got := clearSendFields(line.Message, a.ids), clearSendFields(sent.Message, nil); sent.To != line.To ||
		!proto.Equal(want, got) {
		a.t.Errorf("line %d: the connector sent %v to %s, want %v to %s", entry.Seq, got, sent.To, want, line.To)
	}
	if want, got := clearUpload(proto.CloneOf(line.Message)), clearUpload(proto.CloneOf(sent.Message)); got != want {
		a.t.Errorf("line %d: the connector sent a thumbnail %t, want %t", entry.Seq, got, want)
	}
	a.checkKept(entry, line.Response, sent.ID)
	a.checkSentRow(entry, rowid, a.messages[line.Response.ID], target)
	a.last = line.Response.ID
}

// checkKept checks the connector kept the send as WhatsApp answered it, response with the replay's id: bridgev2's
// message for it names its chat, its sender and their device, and its time. Of the response's fields, left out:
// DebugTimings, which time the replay's run; and ServerID, which WhatsApp gives a newsletter's message alone and the
// connector keeps none of.
func (a *appSends) checkKept(entry replay.RecordingEntry, response whatsmeow.SendResponse, replayed types.MessageID) {
	message, err := a.started.br.DB.Message.GetFirstPartByID(a.t.Context(), a.account.ID,
		waid.MakeMessageID(response.Chat, response.Sender, replayed))
	if err != nil || message == nil {
		a.t.Fatalf("line %d: the connector kept no message for the send as WhatsApp answered it: %v", entry.Seq, err)
	}
	device := message.Metadata.(*waid.MessageMetadata).SenderDeviceID
	if message.SenderID != waid.MakeUserID(response.Sender) || device != response.Sender.Device ||
		!message.Timestamp.Equal(response.Timestamp) {
		a.t.Errorf("line %d: the connector kept the send from %s:%d at %s, want %s at %s", entry.Seq,
			message.SenderID, device, message.Timestamp.UTC(), response.Sender, response.Timestamp.UTC())
	}
	a.messages[response.ID] = message
}

// sendFromApp has the app send what a MatrixResult line names, which the case recorded no more of, through the outbox's
// door: a reaction to the last served send, or the removal of the app's reaction to it. The connector handles it as
// the line says, and the account's phone opens the reaction it sent.
func (a *appSends) sendFromApp(entry replay.RecordingEntry, line *replay.MatrixResult) {
	const reacted = "👍"
	var emoji string
	var err error
	target := a.messages[a.last]
	now := time.Now()
	switch line.Event {
	case "matrixreaction":
		emoji = reacted
		err = a.started.matrix.ReactViaOutbox(a.t.Context(), a.chat, formatOutboxPart(target), emoji, now)
	case "matrixreactionremove":
		// The app names the reaction by what its row holds.
		rows := a.listReactions()
		if len(rows) != 1 {
			a.t.Fatalf("line %d: the chat holds %d reactions to take back, want the app's one", entry.Seq, len(rows))
		}
		err = a.started.matrix.UnreactViaOutbox(a.t.Context(), a.chat, bridge.OutboxReaction{To: formatOutboxPart(target),
			Sender: rows[0].Sender, EmojiID: rows[0].EmojiID}, now)
	default:
		a.t.Fatalf("line %d: the fake cannot serve a Matrix %s", entry.Seq, line.Event)
	}
	synctest.Wait()
	if replay.ClassifyError(err) != line.Error {
		a.t.Errorf("line %d: the connector answered %q, want %q", entry.Seq, replay.ClassifyError(err), line.Error)
	}
	// The row of the app's reaction is the one WhatsApp keys it by: the account's LID in a chat by LID, with no emoji
	// id, since a sender has one reaction to a message.
	var want []coredb.Reaction
	if emoji != "" {
		want = []coredb.Reaction{{ChatID: a.chat, SourceID: string(target.ID),
			Sender: string(waid.MakeUserID(a.client.GetLID())), Emoji: emoji, Ts: now.UnixMilli(), FromMe: true}}
	}
	if got := a.listReactions(); !reflect.DeepEqual(got, want) {
		a.t.Errorf("line %d: the chat holds reactions %+v, want %+v", entry.Seq, got, want)
	}
	if reactions, err := a.started.br.DB.Reaction.GetAllToMessage(a.t.Context(), a.account.ID, target.ID); err != nil ||
		len(reactions) > 1 || emoji != "" && len(reactions) != 1 {
		a.t.Fatalf("line %d: bridgev2 keeps %d reactions to the message, %v", entry.Seq, len(reactions), err)
	}
	sent := a.findSentOne(entry)
	a.unnamed = sent.ID
	reaction := sent.Message.GetReactionMessage()
	if sent.Type != "reaction" || reaction.GetText() != emoji || reaction.GetKey().GetID() != a.ids[a.last] {
		a.t.Errorf("line %d: the connector sent a %s %q to %s, want a reaction %q to the last send", entry.Seq,
			sent.Type, reaction.GetText(), reaction.GetKey().GetID(), emoji)
	}
}

// checkSentRow checks the row the outbox wrote as rowid for the send bridgev2 keeps as message, a reply to replyTo or
// to none, once the network acknowledged it: it is sent, under the network's ids, and replies as the send did. The chat
// holds no other row of the message, and no row but the served sends': WhatsApp echoes no send to the device that sent
// it, and the connector made no row of one.
func (a *appSends) checkSentRow(entry replay.RecordingEntry, rowid int64, message, replyTo *database.Message) {
	var parts []coredb.Message
	err := a.started.store.Read(a.t.Context(), func(q *coredb.Queries) error {
		var err error
		parts, err = q.ListChatParts(a.t.Context(), a.chat)
		return err
	})
	if err != nil {
		a.t.Fatal(err)
	}
	a.rows++
	if len(parts) != a.rows {
		a.t.Errorf("line %d: the chat holds %d rows after %d sends", entry.Seq, len(parts), a.rows)
	}
	var want coredb.Message
	if replyTo != nil {
		want.ReplyTo, want.ReplyToPart = string(replyTo.ID), sql.NullString{String: string(replyTo.PartID), Valid: true}
	}
	for _, part := range parts {
		if part.Rowid != rowid {
			if part.SourceID.String == string(message.ID) {
				a.t.Errorf("line %d: the chat holds a second row of the send", entry.Seq)
			}
			continue
		}
		// The chat holds no message the phone sent, so the user's id in it is none the rows know (coredb's
		// FindOwnSender); phone-sends' case shows a send in a chat that holds one.
		if part.Status != corev1.MessageStatus_MESSAGE_STATUS_SENT || part.SourceID.String != string(message.ID) ||
			part.Part != string(message.PartID) || !part.FromMe || part.Sender != "" {
			a.t.Errorf("line %d: the send's row is %s as %q part %q, from me %t, from %q; want sent as %q part %q, "+
				"from me, from no id", entry.Seq, part.Status, part.SourceID.String, part.Part, part.FromMe,
				part.Sender, message.ID, message.PartID)
		}
		if part.ReplyTo != want.ReplyTo || part.ReplyToPart != want.ReplyToPart {
			a.t.Errorf("line %d: the send's row replies to %q part %v, want %q part %v", entry.Seq, part.ReplyTo,
				part.ReplyToPart, want.ReplyTo, want.ReplyToPart)
		}
		return
	}
	a.t.Errorf("line %d: the outbox kept no row of the send", entry.Seq)
}

func (a *appSends) listReactions() []coredb.Reaction {
	var rows []coredb.Reaction
	if err := a.started.store.Read(a.t.Context(), func(q *coredb.Queries) error {
		var err error
		rows, err = q.ListChatReactions(a.t.Context(), a.chat)
		return err
	}); err != nil {
		a.t.Fatal(err)
	}
	return rows
}

// formatOutboxPart returns the part bridgev2 keeps as message, as the outbox names a part.
func formatOutboxPart(message *database.Message) bridge.OutboxPart {
	return bridge.OutboxPart{Message: string(message.ID), Part: string(message.PartID)}
}

func (a *appSends) findSentOne(entry replay.RecordingEntry) phone.Send {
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

// mautrix-whatsapp, under bridgev2 and the core's Matrix side, keeps what the account's phone sends by its LID, as
// phone-sends recorded it: each text the phone sent to the account's own chat, which WhatsApp names by the LID, is the
// row of its recorded id, from the LID. A send from this device in the chat then takes the LID as its sender, as
// WhatsApp names the user there. That the rows show as the user's own, sent, is the phonesends flow's; the sender's
// LID and the source id are not in the timeline the flow reads.
func TestTheConnectorKeepsPhoneSendsByLID(t *testing.T) {
	entries := readRecordedCase(t, "phone-sends")
	var texts []*events.Message
	for _, entry := range entries {
		if message, ok := entry.Decoded.(*events.Message); ok && message.Message.GetReactionMessage() == nil {
			texts = append(texts, message)
		}
	}
	if len(texts) == 0 {
		t.Fatal("phone-sends holds no text the phone sent")
	}
	own := texts[0].Info.Chat
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhoneWithLID(user, findRecordedCompanion(t, entries))
		started := startBridge(t, server)
		ctx := t.Context()
		u, err := started.br.GetUserByMXID(ctx, bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		process, err := started.network.CreateLogin(ctx, u, connector.LoginFlowIDPhone)
		if err != nil {
			t.Fatal(err)
		}
		account := linkByCode(nil)(t, process, handset).CompleteParams.UserLogin
		synctest.Wait()
		client := account.Client.(*connector.WhatsAppClient)
		if own.User != client.GetLID().User {
			t.Fatalf("phone-sends' texts are to %s, want the account's own chat by its LID", own)
		}
		for _, entry := range entries {
			if message, ok := entry.Decoded.(*events.Message); ok {
				if err := server.ServePhoneMessage(client.Client.Store.GetJID(), message); err != nil {
					t.Fatalf("line %d: %v", entry.Seq, err)
				}
				synctest.Wait()
			}
		}
		chat := findChatID(t, started, account, own)
		lid := waid.MakeUserID(client.GetLID())
		parts := readChatParts(t, started, chat)
		if len(parts) != len(texts) {
			t.Fatalf("the account's own chat holds %d rows, want the phone's %d texts", len(parts), len(texts))
		}
		for i, part := range parts {
			want := waid.MakeMessageID(own, texts[i].Info.Sender, texts[i].Info.ID)
			if part.SourceID.String != string(want) || part.Sender != string(lid) {
				t.Errorf("row %d is %q from %q; want %q from %q", i, part.SourceID.String, part.Sender, want, lid)
			}
		}
		server.AnswerSend(time.Now())
		rowid, err := started.matrix.SendViaOutbox(ctx, chat, bridge.OutboxText{Body: "from the app", At: time.Now()})
		synctest.Wait()
		if err != nil {
			t.Fatalf("bridgev2 took no send: %v", err)
		}
		found := false
		for _, part := range readChatParts(t, started, chat) {
			if part.Rowid == rowid {
				found = true
				if part.Sender != string(lid) || part.Status != corev1.MessageStatus_MESSAGE_STATUS_SENT {
					t.Errorf("the app's send is from %q, %s; want from %q, sent", part.Sender, part.Status, lid)
				}
			}
		}
		if !found {
			t.Error("the outbox kept no row of the app's send")
		}
		if errs := started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
	})
}

// readChatParts reads the core's chat's message rows, oldest first.
func readChatParts(t *testing.T, started started, chat int64) []coredb.Message {
	var parts []coredb.Message
	if err := started.store.Read(t.Context(), func(q *coredb.Queries) error {
		var err error
		parts, err = q.ListChatParts(t.Context(), chat)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return parts
}
