package mobile

import (
	"slices"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// Chats appear while the import runs (C150), and a chat made from the first
// chunk still gets what a later chunk stores for it: WhatsApp sends the
// conversations in several chunks, newest first, and one conversation can have
// messages in more than one. The person sees the chat of the first chunk
// at once, and its older messages join it, with their own times, when the next
// chunk lands, while that chunk's own chats appear next to it.
func TestWhatsAppChatsAppearWhileTheImportRunsAndLaterChunksFillThem(t *testing.T) {
	previous := whatsAppHistoryFillSettle
	whatsAppHistoryFillSettle = 200 * time.Millisecond
	t.Cleanup(func() { whatsAppHistoryFillSettle = previous })
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	runtime.whatsAppSource.Config.HistorySync.DispatchWait = 50 * time.Millisecond
	accountID := "60123456873"
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	self := types.NewJID(accountID+"99", types.HiddenUserServer)
	ada := types.NewJID("201000000081", types.HiddenUserServer)
	bo := types.NewJID("201000000082", types.HiddenUserServer)
	base := time.Now().Add(-72 * time.Hour).Truncate(time.Second)
	conversation := func(chat types.JID, newest time.Time, messages ...*waHistorySync.HistorySyncMsg) *waHistorySync.Conversation {
		return &waHistorySync.Conversation{ID: proto.String(chat.String()), Messages: messages, LastMsgTimestamp: proto.Uint64(uint64(newest.Unix()))}
	}
	// The chat's messages with the time each was sent, in the order the store
	// holds them (the time order of a chat's timeline is the timeline's to
	// keep, by sentAt: a message that arrives late has a later sequence).
	timelineAt := func(chat types.JID) map[string]time.Time {
		key := localmatrix.ChatKey("whatsapp", accountID, chat.String())
		page := callNative[readTimelineResponse](t, runtime, "readTimeline", nativeRequest(t, runtime, map[string]any{"chatKey": key, "limit": 20}))
		sent := map[string]time.Time{}
		for _, event := range page.Events {
			at, err := time.Parse(time.RFC3339Nano, event.SentAt)
			if err != nil {
				t.Fatalf("message %q has sentAt %q", event.Text, event.SentAt)
			}
			sent[event.Text] = at
		}
		return sent
	}
	timeline := func(chat types.JID) []string {
		var texts []string
		for text := range timelineAt(chat) {
			texts = append(texts, text)
		}
		slices.Sort(texts)
		return texts
	}
	// The first chunk: Ada's two newest messages.
	client.Client.DangerousInternals().DispatchEvent(inlineHistoryChunk(t, self, "3EB0CHUNK1", waHistorySync.HistorySync_INITIAL_BOOTSTRAP, 1, 0, []*waHistorySync.Conversation{
		conversation(ada, base.Add(4*time.Minute),
			historyMessage(ada, "ADA-4", "see you at six", false, base.Add(4*time.Minute)),
			historyMessage(ada, "ADA-3", "sounds good", true, base.Add(3*time.Minute))),
	}))
	first := eventually(t, "Ada's chat from the first chunk", func() ([]string, bool) {
		texts := timeline(ada)
		return texts, len(texts) == 2
	})
	if !slices.Equal(first, []string{"see you at six", "sounds good"}) {
		t.Fatalf("Ada's messages after the first chunk = %q", first)
	}
	// The second chunk: Bo, a chat of its own, and Ada's older messages.
	client.Client.DangerousInternals().DispatchEvent(inlineHistoryChunk(t, self, "3EB0CHUNK2", waHistorySync.HistorySync_RECENT, 2, 100, []*waHistorySync.Conversation{
		conversation(bo, base.Add(time.Hour),
			historyMessage(bo, "BO-1", "the invoice is attached", false, base.Add(time.Hour))),
		conversation(ada, base.Add(4*time.Minute),
			historyMessage(ada, "ADA-2", "dinner tonight?", false, base.Add(2*time.Minute)),
			historyMessage(ada, "ADA-1", "hello", false, base.Add(time.Minute))),
	}))
	eventually(t, "Bo's chat from the second chunk", func() (int, bool) {
		texts := timeline(bo)
		return len(texts), len(texts) == 1
	})
	sent := eventually(t, "Ada's older messages from the second chunk", func() (map[string]time.Time, bool) {
		found := timelineAt(ada)
		return found, len(found) == 4
	})
	// All four are there, each at the time it was sent.
	for text, want := range map[string]time.Time{
		"see you at six": base.Add(4 * time.Minute), "sounds good": base.Add(3 * time.Minute),
		"dinner tonight?": base.Add(2 * time.Minute), "hello": base.Add(time.Minute),
	} {
		if got, ok := sent[text]; !ok || !got.Equal(want) {
			t.Fatalf("Ada's %q was sent at %v, want %v (all: %v)", text, got, want, sent)
		}
	}
}
