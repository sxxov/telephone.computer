package mobile

import (
	"testing"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// Message info (M14): the receipts WhatsApp reports for the account's own
// messages arrive through the bridge as read and delivery receipts, and read as
// who read and who was delivered each. A person's read receipt is theirs: it
// never moves the account's own read position.

// ownEcho is a message the account sent from another of its devices, which the
// source tells this one: the account's own message in a chat.
func (fixture *chatFixture) ownEcho(t *testing.T, chat types.JID, id string, at time.Time) {
	t.Helper()
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: fixture.self, IsFromMe: true, IsGroup: chat.Server == types.GroupServer},
			ID: types.MessageID(id), Timestamp: at},
		Message: &waE2E.Message{Conversation: proto.String("on my way")},
	})
	fixture.waitFor(t, "the account's own message", `SELECT count(*) FROM local_event WHERE message_id LIKE ?`, "%:"+id)
}

func (fixture *chatFixture) receipt(chat, reader types.JID, kind types.ReceiptType, at time.Time, ids ...string) {
	ids2 := make([]types.MessageID, 0, len(ids))
	for _, id := range ids {
		ids2 = append(ids2, types.MessageID(id))
	}
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Receipt{
		MessageSource: types.MessageSource{Chat: chat, Sender: reader, IsGroup: chat.Server == types.GroupServer},
		MessageIDs:    ids2, Timestamp: at, Type: kind,
	})
}

func (fixture *chatFixture) info(t *testing.T, conversation, messageID string) readMessageInfoResponse {
	t.Helper()
	return callNative[readMessageInfoResponse](t, fixture.runtime, "readMessageInfo", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, conversation), "messageId": messageID}))
}

func TestMessageInfoOfADirectChatsOwnMessageShowsDeliveryAndReadAndIgnoresNobodyElse(t *testing.T) {
	fixture := newChatFixture(t, "60123456921")
	peer := fixture.hearFromPeer(t, "2055550121")
	fixture.ownEcho(t, peer, "3EB0MINE1", time.Now().Add(-time.Hour).Truncate(time.Second))
	// The account's message is an hour older than the person's hello, so it is not the newest in the timeline (C150).
	messageID := peer.String() + ":" + fixture.self.String() + ":3EB0MINE1"
	if info := fixture.info(t, peer.String(), messageID); info.Kind != "found" || !info.Mine || info.Read.Total != 0 || info.Delivered.Total != 0 {
		t.Fatalf("a message nobody has acknowledged = %+v", info)
	}
	chatKey := localmatrix.ChatKey("whatsapp", fixture.account, peer.String())
	unreadBefore := func() int64 {
		list := callNative[listChatsResponse](t, fixture.runtime, "listChats", nativeRequest(t, fixture.runtime, map[string]any{"limit": 10}))
		for _, chat := range list.Chats {
			if chat.ChatKey == chatKey {
				return chat.UnreadCount
			}
		}
		t.Fatal("the direct chat is not listed")
		return 0
	}()

	readAt := time.Now().Add(-10 * time.Minute).Truncate(time.Second)
	fixture.receipt(peer, peer, types.ReceiptTypeDelivered, readAt.Add(-time.Minute), "3EB0MINE1")
	fixture.receipt(peer, peer, types.ReceiptTypeRead, readAt, "3EB0MINE1")
	got := eventually(t, "the receipts", func() (readMessageInfoResponse, bool) {
		info := fixture.info(t, peer.String(), messageID)
		return info, info.Read.Total == 1 && info.Delivered.Total == 1
	})
	peerID := string(waid.MakeUserID(peer))
	if got.Read.People[0].UserID != peerID || got.Delivered.People[0].UserID != peerID {
		t.Fatalf("receipts = %+v", got)
	}
	read, err := time.Parse(time.RFC3339Nano, got.Read.People[0].At)
	if err != nil || !read.Equal(readAt) {
		t.Fatalf("the read time = %q, %v; want %v", got.Read.People[0].At, err, readAt)
	}
	// The person's read of the account's message is not the account reading the chat.
	var unreadAfter int64
	list := callNative[listChatsResponse](t, fixture.runtime, "listChats", nativeRequest(t, fixture.runtime, map[string]any{"limit": 10}))
	for _, chat := range list.Chats {
		if chat.ChatKey == chatKey {
			unreadAfter = chat.UnreadCount
		}
	}
	if unreadAfter != unreadBefore {
		t.Fatalf("a read receipt from the person changed the chat's unread count from %d to %d", unreadBefore, unreadAfter)
	}
	// The person's own message has no receipts to show.
	if theirs := fixture.info(t, peer.String(), "2055550121@lid:2055550121@lid:3EB0HELLO2055550121"); theirs.Kind != "found" || theirs.Mine || theirs.Read.Total != 0 {
		t.Fatalf("the person's message = %+v", theirs)
	}
	if missing := fixture.info(t, peer.String(), "none:none:none"); missing.Kind != "unavailable" || missing.SentAt != nil {
		t.Fatalf("a message the chat lacks = %+v", missing)
	}
}

func TestMessageInfoOfAGroupMessageListsEachMemberWhoReadItInOrder(t *testing.T) {
	fixture := newChatFixture(t, "60123456922")
	group := fixture.joinGroup(t, "120363412345678951", groupSettings{topic: "Lunch", selfAdmin: true})
	sent := time.Now().Add(-time.Hour).Truncate(time.Second)
	fixture.ownEcho(t, group, "3EB0MINE2", sent)
	messageID := fixture.newestMessage(t, group.String())
	mum := types.NewJID("20"+group.User[len(group.User)-8:], types.HiddenUserServer)
	wei := types.NewJID("21"+group.User[len(group.User)-8:], types.HiddenUserServer)
	fixture.receipt(group, wei, types.ReceiptTypeRead, sent.Add(20*time.Minute), "3EB0MINE2")
	fixture.receipt(group, mum, types.ReceiptTypeRead, sent.Add(10*time.Minute), "3EB0MINE2")
	got := eventually(t, "both readers", func() (readMessageInfoResponse, bool) {
		info := fixture.info(t, group.String(), messageID)
		return info, info.Read.Total == 2
	})
	if got.Read.People[0].UserID != string(waid.MakeUserID(mum)) || got.Read.People[1].UserID != string(waid.MakeUserID(wei)) {
		t.Fatalf("readers = %+v, want the earlier reader first", got.Read.People)
	}
	// A later message of the account is read by nobody yet, and the earlier read does not cover it.
	fixture.ownEcho(t, group, "3EB0MINE3", sent.Add(30*time.Minute))
	later := fixture.newestMessage(t, group.String())
	if info := fixture.info(t, group.String(), later); info.Read.Total != 0 {
		t.Fatalf("a message sent after both reads = %+v", info)
	}
	// A receipt that arrives late for an older message does not move a reader back.
	fixture.receipt(group, wei, types.ReceiptTypeRead, sent.Add(40*time.Minute), "3EB0MINE2")
	again := fixture.info(t, group.String(), messageID)
	read, err := time.Parse(time.RFC3339Nano, again.Read.People[1].At)
	if again.Read.Total != 2 || err != nil || !read.Equal(sent.Add(20*time.Minute)) {
		t.Fatalf("readers after a repeated receipt = %+v", again.Read)
	}
}
