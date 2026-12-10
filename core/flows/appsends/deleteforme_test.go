package appsends_test

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

// A delete for me erases the user's messages on this phone at once and tells WhatsApp nothing, as the owner ruled
// until a network can sync one: the phone's own text and one sent from the app, each deleted for me, are gone from the
// timeline, and the phone takes no message. An edit and a reaction the phone sends to them afterwards bring nothing of
// them back. A delete for everyone is refused, with nothing changed, until the outbox can send one.
func TestADeleteForMeErasesTheUsersMessagesHereAndTellsWhatsAppNothing(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "app-sends")
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		chat, message := a.core.Services.Chat, a.core.Services.Message
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		opener := app.ReadTimeline(t, chat, a.chat)[0].GetKey()
		a.server.AnswerSend(time.Now())
		sent, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		synctest.Wait()
		took := a.server.ListSends()
		if len(took) != 1 {
			t.Fatalf("the phone took %d messages for the send, want 1", len(took))
		}
		own := sent.GetQueued().GetKey()
		if got := a.readRowStatus(own); got != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Fatalf("the send is %s, want it sent", got)
		}

		refused, err := message.Delete(t.Context(), &corev1.DeleteRequest{MessageKey: own, ForEveryone: true})
		if err != nil || refused.GetRefused().GetReason() != corev1.DeleteRefusal_DELETE_REFUSAL_NOT_ALLOWED {
			t.Fatalf("Delete for everyone = refused %s (%v), want it refused not allowed",
				refused.GetRefused().GetReason(), err)
		}
		if rows := app.ReadTimeline(t, chat, a.chat); len(rows) != 2 ||
			a.readRowStatus(own) != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Fatalf("after a refused delete the chat shows %d rows, want the opener and the sent send", len(rows))
		}

		for _, key := range []string{opener, own} {
			deleted, err := message.Delete(t.Context(), &corev1.DeleteRequest{MessageKey: key})
			if err != nil || deleted.GetQueued() == nil {
				t.Fatalf("Delete for me = queued %t (%v), want it queued", deleted.GetQueued() != nil, err)
			}
		}
		if rows := app.ReadTimeline(t, chat, a.chat); len(rows) != 0 {
			t.Fatalf("at once after the deletes for me the chat shows %d rows, want none", len(rows))
		}
		synctest.Wait()
		if took := a.server.ListSends(); len(took) != 0 {
			t.Fatalf("the phone took %d messages for the deletes for me, want none", len(took))
		}

		ownChat := findFirstSend(t, entries).Response.Chat
		for _, later := range []*events.Message{makePhoneEdit(buildOpener(ownChat)),
			makePhoneReaction(ownChat, took[0].ID)} {
			if err := a.server.ServePhoneMessage(a.companion, later); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
		}
		if rows := app.ReadTimeline(t, chat, a.chat); len(rows) != 0 {
			t.Errorf("after the phone's edit and reaction the chat shows %d rows, want none", len(rows))
		}
		if took := a.server.ListSends(); len(took) != 0 {
			t.Errorf("the phone took %d messages after its edit and reaction, want none", len(took))
		}
	})
}

// makePhoneEdit returns the account's phone editing its message target to a new text.
func makePhoneEdit(target *events.Message) *events.Message {
	info := target.Info
	info.ID += "-edit"
	info.Timestamp = info.Timestamp.Add(time.Second)
	info.Edit = types.EditAttributeMessageEdit
	// BuildEdit reads nothing of the client's.
	edit := new(whatsmeow.Client).BuildEdit(info.Chat, target.Info.ID, &waE2E.Message{Conversation: new(sink.Sentinel)})
	return &events.Message{Info: info, RawMessage: &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{
		DestinationJID: new(info.Chat.String()), Message: edit,
	}}}
}

// makePhoneReaction returns the account's phone reacting in its own chat, own, to the user's message target.
func makePhoneReaction(own types.JID, target types.MessageID) *events.Message {
	reaction := &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{
		RemoteJID: proto.String(own.String()), FromMe: proto.Bool(true), ID: proto.String(target)},
		Text: proto.String("👍"), SenderTimestampMS: proto.Int64(time.Now().UnixMilli())}}
	return &events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: own, Sender: own,
		IsFromMe: true, RecipientAlt: types.NewJID(user, types.DefaultUserServer)}, ID: "3EB0000000000000000002",
		Type: "reaction", Timestamp: time.Now()}, RawMessage: &waE2E.Message{
		DeviceSentMessage: &waE2E.DeviceSentMessage{DestinationJID: proto.String(own.String()), Message: reaction}}}
}

// errRefusedSend is the test network refusing a send.
var errRefusedSend = errors.New("the network refused the send")

// holder is an account's client that holds each send the user makes until release closes, then refuses it, and
// counts the messages it was handed.
type holder struct {
	network.Taker
	release chan struct{}
	handed  int
}

func (h *holder) HandleMatrixMessage(context.Context, *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse,
	error,
) {
	h.handed++
	<-h.release
	return nil, errRefusedSend
}

// A delete for me erases a contact's message on this phone, and the network's later edit and reaction to it bring
// nothing of it back. A send still pending is refused with its row unchanged, since erasing it would not stop it; once
// the network fails it, its row is erased; the network took the send alone as a message. WhatsApp's fake serves no
// message from another person, so the chats are a test network's, and the fake's test above, whose ListSends sees
// every kind of event, shows that a delete for me sends nothing.
func TestADeleteForMeErasesAContactsMessageAndAFailedSendButNotOneStillPending(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		client := &holder{release: make(chan struct{})}
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client }}
		c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})
		user, err := testnet.FindBridge().GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		account, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "account"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		chat, message := c.Services.Chat, c.Services.Message
		portal := networkid.PortalKey{ID: "contact", Receiver: account.ID}
		contact := bridgev2.EventSender{Sender: "contact"}
		meta := func(kind bridgev2.RemoteEventType) simplevent.EventMeta {
			return simplevent.EventMeta{Type: kind, PortalKey: portal, Sender: contact, Timestamp: time.Now(),
				CreatePortal: true}
		}
		queue := func(evt bridgev2.RemoteEvent) {
			if res := account.QueueRemoteEvent(evt); !res.Success {
				t.Fatalf("the network's %s was not handled: %v", evt.GetType(), res.Error)
			}
			synctest.Wait()
		}
		key := canon.FormatChatKey("testnet", "account", "contact")

		queue(&simplevent.PreConvertedMessage{EventMeta: meta(bridgev2.RemoteEventMessage), ID: "c1",
			Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
				Content: &event.MessageEventContent{MsgType: event.MsgText, Body: sink.Sentinel}}}}})
		rows := app.ReadTimeline(t, chat, key)
		if len(rows) != 1 {
			t.Fatalf("the contact's chat shows %d rows, want their message", len(rows))
		}
		deleted, err := message.Delete(t.Context(), &corev1.DeleteRequest{MessageKey: rows[0].GetKey()})
		if err != nil || deleted.GetQueued() == nil {
			t.Fatalf("Delete for me = queued %t (%v), want it queued", deleted.GetQueued() != nil, err)
		}
		if rows := app.ReadTimeline(t, chat, key); len(rows) != 0 {
			t.Fatalf("at once after the delete for me the chat shows %d rows, want none", len(rows))
		}
		queue(&simplevent.Message[string]{EventMeta: meta(bridgev2.RemoteEventEdit), Data: sink.Sentinel,
			TargetMessage: "c1", ConvertEditFunc: func(_ context.Context, _ *bridgev2.Portal, _ bridgev2.MatrixAPI,
				existing []*database.Message, body string,
			) (*bridgev2.ConvertedEdit, error) {
				return &bridgev2.ConvertedEdit{ModifiedParts: []*bridgev2.ConvertedEditPart{{Part: existing[0],
					Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText, Body: body}}}}, nil
			}})
		queue(&simplevent.Reaction{EventMeta: meta(bridgev2.RemoteEventReaction), TargetMessage: "c1", Emoji: "👍"})
		if rows := app.ReadTimeline(t, chat, key); len(rows) != 0 {
			t.Fatalf("after the network's edit and reaction the chat shows %d rows, want none", len(rows))
		}

		sending := make(chan error, 1)
		go func() {
			_, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: key, Text: sink.Sentinel})
			sending <- err
		}()
		synctest.Wait()
		rows = app.ReadTimeline(t, chat, key)
		if len(rows) != 1 || rows[0].GetStatus() != corev1.MessageStatus_MESSAGE_STATUS_PENDING {
			t.Fatalf("while the network holds the send the chat shows %d rows, want it pending", len(rows))
		}
		send := rows[0].GetKey()
		refused, err := message.Delete(t.Context(), &corev1.DeleteRequest{MessageKey: send})
		if err != nil || refused.GetRefused().GetReason() != corev1.DeleteRefusal_DELETE_REFUSAL_NOT_ALLOWED {
			t.Fatalf("Delete for me of a pending send = refused %s (%v), want it refused not allowed",
				refused.GetRefused().GetReason(), err)
		}
		if rows := app.ReadTimeline(t, chat, key); len(rows) != 1 ||
			rows[0].GetStatus() != corev1.MessageStatus_MESSAGE_STATUS_PENDING {
			t.Fatal("the refused delete for me changed the pending send's row")
		}

		close(client.release)
		if err := <-sending; err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		rows = app.ReadTimeline(t, chat, key)
		if len(rows) != 1 || rows[0].GetStatus() != corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE {
			t.Fatalf("once the network refused the send the chat shows %d rows, want it failed", len(rows))
		}
		deleted, err = message.Delete(t.Context(), &corev1.DeleteRequest{MessageKey: send})
		if err != nil || deleted.GetQueued() == nil {
			t.Fatalf("Delete for me of a failed send = queued %t (%v), want it queued", deleted.GetQueued() != nil, err)
		}
		if rows := app.ReadTimeline(t, chat, key); len(rows) != 0 {
			t.Errorf("after the failed send's delete for me the chat shows %d rows, want none", len(rows))
		}
		if client.handed != 1 {
			t.Errorf("the network was handed %d messages, want the send alone", client.handed)
		}
	})
}
