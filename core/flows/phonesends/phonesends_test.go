package phonesends_test

import (
	"bytes"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

// user is the account the fake's phone pairs the core to.
const user = "15550000001"

func TestTheTimelineShowsThePhonesMessagesReactionsAndEdit(t *testing.T) {
	t.Parallel()
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", "phone-sends")))
	if err != nil {
		t.Fatal(err)
	}
	var texts []*events.Message
	for _, entry := range entries {
		if message, ok := entry.Decoded.(*events.Message); ok && message.Message.GetReactionMessage() == nil {
			texts = append(texts, message)
		}
	}
	if len(texts) == 0 {
		t.Fatal("phone-sends holds no text the phone sent")
	}
	target := texts[0]
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhoneWithLID(user, phone.FindRecordedCompanion(t, entries))
		network := whatsapp.New()
		dial := server.MakeWebSettings()
		network.Dial = &dial
		c := core.New(app.Host{}.Serve(), nil, network)
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		synctest.Wait()
		// Bridgev2 creates the portal under the account's LID as the first text arrives.
		chat := canon.FormatChatKey(network.Connector.GetName().NetworkID, user, string(waid.MakePortalID(target.Info.Chat)))
		var reacted bool
		for _, entry := range entries {
			if message, ok := entry.Decoded.(*events.Message); ok {
				if err := server.ServePhoneMessage(handset.FindCompanion(), message); err != nil {
					t.Fatalf("line %d: %v", entry.Seq, err)
				}
				synctest.Wait()
				if reaction := message.Message.GetReactionMessage(); reaction != nil {
					if reaction.GetKey().GetID() != target.Info.ID {
						t.Fatal("the recorded reaction targets a different message")
					}
					checkPhoneReaction(t, c.Services.Chat, chat, reaction.GetText())
					reacted = reacted || reaction.GetText() != ""
				}
			}
		}
		if !reacted {
			t.Fatal("phone-sends contains no reaction add")
		}
		rows := app.ReadTimeline(t, c.Services.Chat, chat)
		if len(rows) != len(texts) {
			t.Fatalf("the account's own chat %s shows %d rows; want the phone's %d texts", chat, len(rows), len(texts))
		}
		for i, row := range rows {
			if !row.GetFromMe() || row.GetStatus() != corev1.MessageStatus_MESSAGE_STATUS_SENT {
				t.Errorf("row %d is from me %t, %s; want from me, sent", i, row.GetFromMe(), row.GetStatus())
			}
		}
		if err := server.ServePhoneMessage(handset.FindCompanion(), makePhoneEdit(target)); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		edited := app.ReadTimeline(t, c.Services.Chat, chat)
		if len(edited) != len(rows) || edited[0].GetKey() != rows[0].GetKey() {
			t.Fatal("the edit should update the existing row")
		}
		if !edited[0].GetEdited() || edited[0].GetText() != sink.Sentinel {
			t.Error("the edited row is missing its new content or edit mark")
		}
	})
}

func checkPhoneReaction(t *testing.T, chat corev1.ChatService, key, emoji string) {
	rows := app.ReadTimeline(t, chat, key)
	if len(rows) == 0 {
		t.Fatal("the reacted-to message is missing")
	}
	reactions := rows[0].GetReactions()
	if emoji == "" {
		if len(reactions) != 0 {
			t.Error("the removed reaction is still visible")
		}
		return
	}
	if len(reactions) != 1 || reactions[0].GetEmoji() != emoji ||
		reactions[0].GetCount() != 1 || !reactions[0].GetMine() {
		t.Error("the first row is missing the user's reaction")
	}
}

func makePhoneEdit(target *events.Message) *events.Message {
	info := target.Info
	info.ID += "-edit"
	info.Timestamp = info.Timestamp.Add(time.Second)
	info.Edit = types.EditAttributeMessageEdit
	// The recording has no edit. Let whatsmeow build one for the recorded message.
	edit := new(whatsmeow.Client).BuildEdit(info.Chat, target.Info.ID, &waE2E.Message{Conversation: new(sink.Sentinel)})
	return &events.Message{Info: info, RawMessage: &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{
		DestinationJID: new(info.Chat.String()), Message: edit,
	}}}
}
