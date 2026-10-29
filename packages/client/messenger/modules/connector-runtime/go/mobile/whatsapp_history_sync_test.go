package mobile

import (
	"bytes"
	"compress/zlib"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// historyMessage is one stored message of a history sync conversation.
func historyMessage(chat types.JID, id, text string, fromMe bool, at time.Time) *waHistorySync.HistorySyncMsg {
	return &waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{
		Key:              &waCommon.MessageKey{RemoteJID: proto.String(chat.String()), FromMe: proto.Bool(fromMe), ID: proto.String(id)},
		Message:          &waE2E.Message{Conversation: proto.String(text)},
		MessageTimestamp: proto.Uint64(uint64(at.Unix())),
	}}
}

// inlineHistorySync is the notification a phone sends for its first sync:
// the compressed blob rides inside it, so nothing downloads.
func inlineHistorySync(t *testing.T, self types.JID, conversations []*waHistorySync.Conversation) *events.Message {
	t.Helper()
	return inlineHistoryChunk(t, self, "3EB0HISTORYSYNC", waHistorySync.HistorySync_INITIAL_BOOTSTRAP, 1, 100, conversations)
}

// inlineHistoryChunk is one chunk of a sync, of the given kind, order and
// progress, with its blob inside the notification.
func inlineHistoryChunk(t *testing.T, self types.JID, id string, kind waHistorySync.HistorySync_HistorySyncType, order, progress uint32, conversations []*waHistorySync.Conversation) *events.Message {
	t.Helper()
	blob, err := proto.Marshal(&waHistorySync.HistorySync{
		SyncType: kind.Enum(), Conversations: conversations,
		ChunkOrder: proto.Uint32(order), Progress: proto.Uint32(progress),
	})
	if err != nil {
		t.Fatal(err)
	}
	var compressed bytes.Buffer
	writer := zlib.NewWriter(&compressed)
	if _, err := writer.Write(blob); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: self, Sender: self, IsFromMe: true},
			ID:            types.MessageID(id), Timestamp: time.Now().Truncate(time.Second),
		},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
			Type: waE2E.ProtocolMessage_HISTORY_SYNC_NOTIFICATION.Enum(),
			HistorySyncNotification: &waE2E.HistorySyncNotification{
				SyncType:                          waE2E.HistorySyncType(kind).Enum(),
				InitialHistBootstrapInlinePayload: compressed.Bytes(),
				ChunkOrder:                        proto.Uint32(order), Progress: proto.Uint32(progress),
			},
		}},
	}
}

// The chat list was empty after linking: max_initial_conversations was zero,
// so the first history sync created no chat, and bridgev2 backfill was off, so
// the history sync notification was not even queued. This runs the pinned
// connector's own history sync against the fake server and reads the chats
// and their messages back through the app's native API.
func TestWhatsAppFirstHistorySyncCreatesChatsAndBackfillsTheirMessages(t *testing.T) {
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	// The connector waits this long after the last chunk before it creates
	// the chats (production: a minute, pinned in platform_policy_test.go).
	runtime.whatsAppSource.Config.HistorySync.DispatchWait = 50 * time.Millisecond
	accountID := "60123456870"
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	self := types.NewJID(accountID+"99", types.HiddenUserServer)
	alice := types.NewJID("201000000070", types.HiddenUserServer)
	bob := types.NewJID("201000000071", types.HiddenUserServer)
	base := time.Now().Add(-48 * time.Hour).Truncate(time.Second)
	conversation := func(chat types.JID, messages ...*waHistorySync.HistorySyncMsg) *waHistorySync.Conversation {
		return &waHistorySync.Conversation{ID: proto.String(chat.String()), Messages: messages, LastMsgTimestamp: proto.Uint64(uint64(base.Add(time.Hour).Unix()))}
	}
	// WhatsApp lists a conversation's messages newest first.
	client.Client.DangerousInternals().DispatchEvent(inlineHistorySync(t, self, []*waHistorySync.Conversation{
		conversation(alice,
			historyMessage(alice, "H-ALICE-3", "see you at six", false, base.Add(3*time.Minute)),
			historyMessage(alice, "H-ALICE-2", "sounds good", true, base.Add(2*time.Minute)),
			historyMessage(alice, "H-ALICE-1", "dinner tonight?", false, base.Add(time.Minute))),
		conversation(bob,
			historyMessage(bob, "H-BOB-1", "the invoice is attached", false, base.Add(time.Hour))),
	}))

	aliceChat := localmatrix.ChatKey("whatsapp", accountID, alice.String())
	bobChat := localmatrix.ChatKey("whatsapp", accountID, bob.String())
	chats := eventually(t, "both chats in the chat list", func() (map[string]bool, bool) {
		found := map[string]bool{}
		for _, chat := range callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 10})).Chats {
			found[chat.ChatKey] = true
		}
		return found, found[aliceChat] && found[bobChat]
	})
	if len(chats) != 2 {
		t.Fatalf("chat list = %v, want the two conversations of the sync", chats)
	}
	texts := func(chatKey string, want int) []string {
		return eventually(t, "the messages of "+chatKey, func() ([]string, bool) {
			page := callNative[readTimelineResponse](t, runtime, "readTimeline", nativeRequest(t, runtime, map[string]any{"chatKey": chatKey, "limit": 10}))
			var found []string
			for _, event := range page.Events {
				found = append(found, event.Text)
			}
			return found, len(found) == want
		})
	}
	// Newest first, as the timeline reads.
	if got := texts(aliceChat, 3); got[0] != "see you at six" || got[1] != "sounds good" || got[2] != "dinner tonight?" {
		t.Fatalf("Alice's messages = %q", got)
	}
	if got := texts(bobChat, 1); got[0] != "the invoice is attached" {
		t.Fatalf("Bob's messages = %q", got)
	}
}
