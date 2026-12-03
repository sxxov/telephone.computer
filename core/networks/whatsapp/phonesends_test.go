package whatsapp_test

import (
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types/events"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/phone"
	coredb "telephone.computer/core/store/gen"
)

// mautrix-whatsapp, under bridgev2 and the core's Matrix side, keeps what the account's phone sends by its LID, as
// phone-sends recorded it: each text the phone sent to the account's own chat, which WhatsApp names by the LID, is one
// row of that chat, the user's, sent, from the LID. A send from this device in the chat then takes the LID as its
// sender, as WhatsApp names the user there. The chat is made as the first text arrives in it, as bridgev2 makes a
// chat it has no portal of.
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
			if part.SourceID.String != string(want) || !part.FromMe || part.Sender != string(lid) ||
				part.Status != corev1.MessageStatus_MESSAGE_STATUS_SENT {
				t.Errorf("row %d is %q from %q (from me %t), %s; want %q from %q, from me, sent", i,
					part.SourceID.String, part.Sender, part.FromMe, part.Status, want, lid)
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
