package replay

import (
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// historyOf is a history sync holding original, as the account's phone sends one.
func historyOf(original *events.Message) *waHistorySync.HistorySync {
	return &waHistorySync.HistorySync{
		SyncType: waHistorySync.HistorySync_RECENT.Enum(),
		Conversations: []*waHistorySync.Conversation{{
			ID: proto.String(original.Info.Chat.String()),
			Messages: []*waHistorySync.HistorySyncMsg{{Message: &waWeb.WebMessageInfo{
				Key: keyOf(original), Message: original.Message,
				MessageSecret: original.Message.GetMessageContextInfo().GetMessageSecret(),
			}}},
		}},
	}
}

// inlineHistoryOf is the phone's first history notification, with original in the history inline in it.
func inlineHistoryOf(t *testing.T, original *events.Message) any {
	blob, err := EncodeHistory(historyOf(original))
	if err != nil {
		t.Fatal(err)
	}
	return &events.Message{
		Info: types.MessageInfo{MessageSource: original.Info.MessageSource, ID: "3EB0D1D2D3D4D5D6D7D8"},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type:                    waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION.Enum(),
			HistorySyncNotification: &waE2E.HistorySyncNotification{InitialHistBootstrapInlinePayload: blob},
		}},
	}
}

// historySecret is the secret of the one message a history holds.
func historySecret(history *waHistorySync.HistorySync) []byte {
	return history.GetConversations()[0].GetMessages()[0].GetMessage().GetMessageSecret()
}

// An edit's original reaches a recording on any of the lines that carry a message secret: as a message, as a message
// the app sent, in a history chunk, or in the history inline in its notification. From each, the scrubber learns the
// secret, and the scrubbed edit opens under the synthetic secret that line's scrubbed messageSecret holds.
func TestAnEditOpensUnderItsOriginalsSecretFromAnyLine(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		line   func(t *testing.T, original *events.Message) any
		secret func(t *testing.T, scrubbed any) []byte
	}{
		{
			name: "a message",
			line: func(_ *testing.T, original *events.Message) any { return original },
			secret: func(_ *testing.T, scrubbed any) []byte {
				return messageSecret(scrubbed.(*events.Message).Message)
			},
		},
		{
			name: "a message the app sent",
			line: func(_ *testing.T, original *events.Message) any {
				return &SendResult{To: original.Info.Chat, Message: original.Message,
					Response: whatsmeow.SendResponse{ID: original.Info.ID, Sender: original.Info.Sender}}
			},
			secret: func(_ *testing.T, scrubbed any) []byte { return messageSecret(scrubbed.(*SendResult).Message) },
		},
		{
			name: "a history chunk",
			line: func(_ *testing.T, original *events.Message) any {
				return &events.HistorySync{Data: historyOf(original)}
			},
			secret: func(_ *testing.T, scrubbed any) []byte { return historySecret(scrubbed.(*events.HistorySync).Data) },
		},
		{
			name: "the history inline in its notification",
			line: inlineHistoryOf,
			secret: func(t *testing.T, scrubbed any) []byte {
				blob := scrubbed.(*events.Message).Message.GetProtocolMessage().GetHistorySyncNotification().
					GetInitialHistBootstrapInlinePayload()
				history, err := DecodeHistory(blob)
				if err != nil {
					t.Fatal(err)
				}
				return historySecret(history)
			},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			original := originalMessage(peerLID, ownLID, true)
			content := &waE2E.Message{Conversation: proto.String("the words after the edit")}
			scrubber := NewScrubber(testKey, testBase)
			line := scrubber.Scrub(c.line(t, original))
			edit := scrubber.Scrub(phoneEdit(t, original, content)).(*events.Message)

			// The replay client stores the secret from the scrubbed line, under the original's scrubbed key.
			target := edit.Message.GetSecretEncryptedMessage().GetTargetMessageKey()
			stored := &events.Message{
				Info: types.MessageInfo{MessageSource: edit.Info.MessageSource, ID: target.GetID()},
				Message: &waE2E.Message{MessageContextInfo: &waE2E.MessageContextInfo{
					MessageSecret: c.secret(t, line),
				}},
			}
			got, err := openEdit(t.Context(), clientHolding(ownLID, stored), edit)
			if err != nil {
				t.Fatalf("whatsmeow does not open the scrubbed edit under the line's scrubbed secret: %v", err)
			}
			got.(*waE2E.Message).MessageContextInfo = nil
			if want := NewScrubber(testKey, testBase).Scrub(content).(proto.Message); !proto.Equal(got, want) {
				t.Error("the opened content is not the content scrubbed")
			}
		})
	}
}
