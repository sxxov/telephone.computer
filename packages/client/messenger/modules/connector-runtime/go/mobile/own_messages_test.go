package mobile

import (
	"slices"
	"strconv"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// The account's own messages and what the source tells of them (C150), fed to
// the connector as whatsmeow delivers them: the account's own message from its
// phone names the account by a hidden id (a LID), not the number it linked
// with, and the read, delivered and read-self receipts name messages by chat,
// sender and id.

func (fixture *chatFixture) timelineOf(t *testing.T, conversation string) []timelineEvent {
	t.Helper()
	page := callNative[readTimelineResponse](t, fixture.runtime, "readTimeline", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, conversation), "limit": 20}))
	return page.Events
}

// chatList is the chats list as the app reads it, newest chat first.
func (fixture *chatFixture) chatList(t *testing.T) []chatSummary {
	t.Helper()
	return callNative[listChatsResponse](t, fixture.runtime, "listChats", nativeRequest(t, fixture.runtime, map[string]any{"limit": 20})).Chats
}

func (fixture *chatFixture) listed(t *testing.T, conversation string) chatSummary {
	t.Helper()
	for _, chat := range fixture.chatList(t) {
		if chat.ConversationID == conversation {
			return chat
		}
	}
	t.Fatalf("%s is not in the chats list", conversation)
	return chatSummary{}
}

// readSelf is the account's read of a chat on another of its devices: the
// source tells this device which person's messages it read.
func (fixture *chatFixture) readSelf(chat, messageSender types.JID, at time.Time, ids ...string) {
	messageIDs := make([]types.MessageID, 0, len(ids))
	for _, id := range ids {
		messageIDs = append(messageIDs, types.MessageID(id))
	}
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Receipt{
		MessageSource: types.MessageSource{Chat: chat, Sender: fixture.self, IsFromMe: true, IsGroup: chat.Server == types.GroupServer},
		MessageIDs:    messageIDs, Timestamp: at, Type: types.ReceiptTypeReadSelf, MessageSender: messageSender,
	})
}

func TestAMessageSentFromThePhoneIsTheAccountsOwnWhateverIdTheSourceNamesAndNeverUnread(t *testing.T) {
	fixture := newChatFixture(t, "60123456931")
	peer := fixture.hearFromPeer(t, "2055550131")
	if unread := fixture.listed(t, peer.String()).UnreadCount; unread != 1 {
		t.Fatalf("unread after the person's hello = %d, want 1", unread)
	}
	fixture.ownEcho(t, peer, "3EB0PHONE1", time.Now().Add(time.Minute).Truncate(time.Second))

	if fixture.self.String() == fixture.account {
		t.Fatal("the fixture's own id must differ from the account's, as a LID does from the number")
	}
	events := fixture.timelineOf(t, peer.String())
	if len(events) != 2 || events[0].SenderID != fixture.account || !events[0].FromMe {
		t.Fatalf("the phone's message = %+v; want the account's own", events)
	}
	if events[1].FromMe || events[1].Status != nil {
		t.Fatalf("the person's hello = %+v; want theirs, with no ticks", events[1])
	}
	if events[0].Status == nil || *events[0].Status != "sent" {
		t.Fatalf("a message nobody has acknowledged has status %v, want sent", events[0].Status)
	}
	chat := fixture.listed(t, peer.String())
	if chat.UnreadCount != 1 || chat.LastEvent == nil || !chat.LastEvent.FromMe || chat.LastSender != nil {
		t.Fatalf("the chat after the account's own message = unread %d, last %+v, sender %v", chat.UnreadCount, chat.LastEvent, chat.LastSender)
	}

	// A group names its last sender, but not when the sender is the account.
	group := fixture.joinGroup(t, "120363412345678961", groupSettings{topic: "Lunch", selfAdmin: true})
	creator := types.NewJID("20"+group.User[len(group.User)-8:], types.HiddenUserServer)
	fixture.client.Client.DangerousInternals().DispatchEvent(groupMessage(group, creator, "3EB0GROUP1", &waE2E.Message{Conversation: proto.String("lunch?")}))
	fixture.waitFor(t, "the group's first message", `SELECT count(*) FROM local_event WHERE portal_id = ?`, group.String())
	if sender := fixture.listed(t, group.String()).LastSender; sender == nil {
		t.Fatal("the group's last sender is not named")
	}
	fixture.ownEcho(t, group, "3EB0PHONE2", time.Now().Add(2*time.Minute).Truncate(time.Second))
	listed := fixture.listed(t, group.String())
	if listed.LastSender != nil || listed.UnreadCount != 1 || listed.LastEvent == nil || !listed.LastEvent.FromMe {
		t.Fatalf("the group after the account's own message = sender %v, unread %d, last %+v", listed.LastSender, listed.UnreadCount, listed.LastEvent)
	}
}

func TestReceiptsGiveTheAccountsOwnMessagesTheirTicksInADirectChatAndAGroup(t *testing.T) {
	fixture := newChatFixture(t, "60123456932")
	peer := fixture.hearFromPeer(t, "2055550132")
	sent := time.Now().Add(time.Minute).Truncate(time.Second)
	fixture.ownEcho(t, peer, "3EB0TICKS1", sent)
	status := func() string {
		got := fixture.timelineOf(t, peer.String())[0].Status
		if got == nil {
			return ""
		}
		return *got
	}
	if status() != "sent" {
		t.Fatalf("status before any receipt = %q, want sent", status())
	}
	fixture.receipt(peer, peer, types.ReceiptTypeDelivered, sent.Add(time.Minute), "3EB0TICKS1")
	eventually(t, "the delivered tick", func() (string, bool) { return status(), status() == "delivered" })
	if last := fixture.listed(t, peer.String()).LastEvent; last == nil || last.Status == nil || *last.Status != "delivered" {
		t.Fatalf("the chats list shows the last message as %+v, want delivered", last)
	}
	fixture.receipt(peer, peer, types.ReceiptTypeRead, sent.Add(2*time.Minute), "3EB0TICKS1")
	eventually(t, "the read tick", func() (string, bool) { return status(), status() == "read" })
	// A message sent after the person's read is not read by it.
	fixture.ownEcho(t, peer, "3EB0TICKS2", sent.Add(10*time.Minute))
	if later := fixture.timelineOf(t, peer.String())[0]; later.Status == nil || *later.Status != "sent" {
		t.Fatalf("a message sent after the read has status %v, want sent", later.Status)
	}

	// In a group a message is delivered once anyone read it, and read once everyone has.
	group := fixture.joinGroup(t, "120363412345678962", groupSettings{topic: "Lunch", selfAdmin: true})
	fixture.ownEcho(t, group, "3EB0TICKS3", sent)
	groupStatus := func() string {
		got := fixture.timelineOf(t, group.String())[0].Status
		if got == nil {
			return ""
		}
		return *got
	}
	creator := types.NewJID("20"+group.User[len(group.User)-8:], types.HiddenUserServer)
	member := types.NewJID("21"+group.User[len(group.User)-8:], types.HiddenUserServer)
	fixture.receipt(group, creator, types.ReceiptTypeRead, sent.Add(time.Minute), "3EB0TICKS3")
	eventually(t, "one reader", func() (string, bool) { return groupStatus(), groupStatus() == "delivered" })
	fixture.receipt(group, member, types.ReceiptTypeRead, sent.Add(2*time.Minute), "3EB0TICKS3")
	eventually(t, "every reader", func() (string, bool) { return groupStatus(), groupStatus() == "read" })
}

func TestReadingAChatOnThePhoneClearsItsUnreadCountAndTellsTheApp(t *testing.T) {
	fixture := newChatFixture(t, "60123456933")
	peer := fixture.hearFromPeer(t, "2055550133")
	if unread := fixture.listed(t, peer.String()).UnreadCount; unread != 1 {
		t.Fatalf("unread after the hello = %d, want 1", unread)
	}
	chatKey := localmatrix.ChatKey("whatsapp", fixture.account, peer.String())
	time.Sleep(200 * time.Millisecond)
	takeChangedChats(t, fixture.runtime)

	fixture.readSelf(peer, peer, time.Now().Truncate(time.Second), "3EB0HELLO2055550133")
	var told []string
	eventually(t, "the app told that the chat changed", func() (bool, bool) {
		told = append(told, takeChangedChats(t, fixture.runtime)...)
		return true, slices.Contains(told, chatKey)
	})
	if unread := fixture.listed(t, peer.String()).UnreadCount; unread != 0 {
		t.Fatalf("unread after the account read the chat on its phone = %d, want 0", unread)
	}
}

func TestAChatMovesToTheTopWhenTheAccountSendsInItFromItsPhone(t *testing.T) {
	fixture := newChatFixture(t, "60123456934")
	older := fixture.hearFromPeer(t, "2055550134")
	time.Sleep(1100 * time.Millisecond)
	newer := fixture.hearFromPeer(t, "2055550135")
	order := func() []string {
		var names []string
		for _, chat := range fixture.chatList(t) {
			names = append(names, chat.ConversationID)
		}
		return names
	}
	if got := order(); len(got) != 2 || got[0] != newer.String() || got[1] != older.String() {
		t.Fatalf("order after two hellos = %v, want the newer chat first", got)
	}
	fixture.ownEcho(t, older, "3EB0PHONE3", time.Now().Add(time.Minute).Truncate(time.Second))
	if got := order(); len(got) != 2 || got[0] != older.String() || got[1] != newer.String() {
		t.Fatalf("order after the account wrote in the older chat from its phone = %v, want it first", got)
	}
	if unread := fixture.listed(t, older.String()).UnreadCount; unread != 1 {
		t.Fatalf("the account's own message changed the unread count to %d, want 1 (the person's hello)", unread)
	}
}

// fromPeer is one more message from the person of a direct chat, sent at `at`.
func (fixture *chatFixture) fromPeer(t *testing.T, peer types.JID, id string, at time.Time) {
	t.Helper()
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: peer, Sender: peer},
			ID: types.MessageID(id), Timestamp: at},
		Message: &waE2E.Message{Conversation: proto.String("again")},
	})
	fixture.waitFor(t, "the person's message", `SELECT count(*) FROM local_event WHERE message_id LIKE ?`, "%:"+id)
}

func TestOpeningAChatInTheAppClearsItsUnreadCountAndLaterNewsCountsAgain(t *testing.T) {
	fixture := newChatFixture(t, "60123456935")
	peer := fixture.hearFromPeer(t, "2055550136")
	chatKey := localmatrix.ChatKey("whatsapp", fixture.account, peer.String())
	now := time.Now().Truncate(time.Second)
	fixture.fromPeer(t, peer, "3EB0NEWS1", now.Add(time.Minute))
	if unread := fixture.listed(t, peer.String()).UnreadCount; unread != 2 {
		t.Fatalf("unread before opening = %d, want 2", unread)
	}
	time.Sleep(200 * time.Millisecond)
	takeChangedChats(t, fixture.runtime)

	got := callNative[markChatReadResponse](t, fixture.runtime, "markChatRead", nativeRequest(t, fixture.runtime, map[string]any{"chatKey": chatKey}))
	if got.Outcome != "done" {
		t.Fatalf("marking the chat read = %+v", got)
	}
	if told := takeChangedChats(t, fixture.runtime); !slices.Contains(told, chatKey) {
		t.Fatalf("the app was told %v, want the chat named so its list reads again", told)
	}
	if unread := fixture.listed(t, peer.String()).UnreadCount; unread != 0 {
		t.Fatalf("unread after opening the chat = %d, want 0", unread)
	}
	// Opening a chat that is read changes nothing and tells nobody.
	callNative[markChatReadResponse](t, fixture.runtime, "markChatRead", nativeRequest(t, fixture.runtime, map[string]any{"chatKey": chatKey}))
	if told := takeChangedChats(t, fixture.runtime); slices.Contains(told, chatKey) {
		t.Fatalf("a chat already read was named again: %v", told)
	}
	// History the source sends after the chat was read is older than what was read: not news.
	fixture.fromPeer(t, peer, "3EB0OLD1", now.Add(-24*time.Hour))
	if unread := fixture.listed(t, peer.String()).UnreadCount; unread != 0 {
		t.Fatalf("an old message that arrived late made the unread count %d, want 0", unread)
	}
	// A new message is.
	fixture.fromPeer(t, peer, "3EB0NEWS2", now.Add(2*time.Minute))
	if unread := fixture.listed(t, peer.String()).UnreadCount; unread != 1 {
		t.Fatalf("unread after a new message = %d, want 1", unread)
	}
}

func TestOpeningAChatTellsWhatsAppItsNewMessagesWereReadInOneReceiptPerSender(t *testing.T) {
	fixture := newChatFixture(t, "60123456951")
	peer := fixture.hearFromPeer(t, "2055550151")
	now := time.Now().Truncate(time.Second)
	fixture.fromPeer(t, peer, "3EB0NEWS51", now.Add(time.Minute))
	fixture.fromPeer(t, peer, "3EB0NEWS52", now.Add(2*time.Minute))
	chatKey := localmatrix.ChatKey("whatsapp", fixture.account, peer.String())
	open := func() {
		callNative[markChatReadResponse](t, fixture.runtime, "markChatRead", nativeRequest(t, fixture.runtime, map[string]any{"chatKey": chatKey}))
	}

	open()
	eventually(t, "the read receipt", func() ([]string, bool) { got := fixture.server.readReceipts(); return got, len(got) >= 1 })
	// The three unread messages, newest first, tell WhatsApp in one receipt: no call for each message.
	if got := fixture.server.readReceipts(); len(got) != 1 ||
		got[0] != "read "+peer.String()+" <nil> 3EB0NEWS52 3EB0NEWS51 3EB0HELLO2055550151" {
		t.Fatalf("receipts sent = %q, want one receipt for the three unread messages, newest first", got)
	}
	// Opening a chat that is read tells nobody; a message that arrives in it is told alone.
	open()
	fixture.fromPeer(t, peer, "3EB0NEWS53", now.Add(3*time.Minute))
	open()
	eventually(t, "the second receipt", func() ([]string, bool) { got := fixture.server.readReceipts(); return got, len(got) >= 2 })
	if got := fixture.server.readReceipts(); len(got) != 2 || got[1] != "read "+peer.String()+" <nil> 3EB0NEWS53" {
		t.Fatalf("receipts sent = %q, want the second for the new message alone", got)
	}

	// In a group each sender's messages are one receipt, naming the sender.
	group := fixture.joinGroup(t, "120363412345678981", groupSettings{topic: "Lunch", selfAdmin: true})
	creator := types.NewJID("20"+group.User[len(group.User)-8:], types.HiddenUserServer)
	member := types.NewJID("21"+group.User[len(group.User)-8:], types.HiddenUserServer)
	for index, sender := range []types.JID{creator, member, creator} {
		fixture.client.Client.DangerousInternals().DispatchEvent(groupMessage(group, sender, "3EB0GROUP5"+strconv.Itoa(index), &waE2E.Message{Conversation: proto.String("hi")}))
		time.Sleep(20 * time.Millisecond)
	}
	fixture.waitFor(t, "the group's messages", `SELECT count(*) FROM local_event WHERE message_id LIKE ?`, "%:3EB0GROUP52")
	callNative[markChatReadResponse](t, fixture.runtime, "markChatRead", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, group.String())}))
	eventually(t, "the group's receipts", func() ([]string, bool) { got := fixture.server.readReceipts(); return got, len(got) >= 4 })
	got := fixture.server.readReceipts()[2:]
	slices.Sort(got)
	want := []string{
		"read " + group.String() + " " + creator.String() + " 3EB0GROUP52 3EB0GROUP50",
		"read " + group.String() + " " + member.String() + " 3EB0GROUP51",
	}
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Fatalf("group receipts = %q, want %q", got, want)
	}
}
