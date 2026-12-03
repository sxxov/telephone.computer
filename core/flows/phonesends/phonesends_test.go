package phonesends_test

import (
	"bytes"
	"context"
	"errors"
	"testing"
	"testing/synctest"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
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
)

// user is the account the fake's phone pairs the core to.
const user = "15550000001"

// What the account's phone sends shows in the app as the user's own: each text the phone sent to the account's own
// chat, as phone-sends recorded them, is one row of that chat's timeline, from the user and sent. WhatsApp names that
// chat by the account's LID, and the core keeps it under that name, as bridgev2 makes a chat it has no portal of when
// its first text arrives.
func TestWhatThePhoneSendsShowsAsTheUsersOwn(t *testing.T) {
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
	own := texts[0].Info.Chat
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhoneWithLID(user, findRecordedCompanion(t, entries))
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
		for _, entry := range entries {
			if message, ok := entry.Decoded.(*events.Message); ok {
				if err := server.ServePhoneMessage(handset.FindCompanion(), message); err != nil {
					t.Fatalf("line %d: %v", entry.Seq, err)
				}
				synctest.Wait()
			}
		}
		chat := canon.FormatChatKey(network.Connector.GetName().NetworkID, user, string(waid.MakePortalID(own)))
		rows := readTimeline(t, c, chat)
		if len(rows) != len(texts) {
			t.Fatalf("the account's own chat %s shows %d rows; want the phone's %d texts", chat, len(rows), len(texts))
		}
		for i, row := range rows {
			if !row.GetFromMe() || row.GetStatus() != corev1.MessageStatus_MESSAGE_STATUS_SENT {
				t.Errorf("row %d is from me %t, %s; want from me, sent", i, row.GetFromMe(), row.GetStatus())
			}
		}
	})
}

// findRecordedCompanion returns the recording client's own LID, with its device, as its first send names it.
func findRecordedCompanion(t *testing.T, entries []replay.RecordingEntry) types.JID {
	for _, entry := range entries {
		if send, ok := entry.Decoded.(*replay.SendResult); ok {
			if sender := send.Response.Sender; sender.Server == types.HiddenUserServer {
				return sender
			}
			break
		}
	}
	t.Fatal("the case's first send is not by the client's LID")
	return types.EmptyJID
}

// window is how many rows the app's first screen of a timeline asks for, more than the recording sends.
const window = 50

// errRead ends a timeline's stream once its first snapshot is read.
var errRead = errors.New("read")

// readTimeline reads the chat's timeline as the app first draws it: the stream's first snapshot of its newest rows.
func readTimeline(t *testing.T, c *core.Core, chat string) []*corev1.TimelineRow {
	var rows []*corev1.TimelineRow
	err := c.Services.Chat.ObserveTimeline(context.Background(),
		&corev1.ObserveTimelineRequest{ChatKey: chat, Limit: window},
		func(update *corev1.ObserveTimelineResponse) error {
			if !update.GetSnapshot() {
				return nil
			}
			rows = update.GetRows()
			return errRead
		})
	if !errors.Is(err, errRead) {
		t.Fatalf("ObserveTimeline of %s = %v; want its snapshot", chat, err)
	}
	return rows
}
