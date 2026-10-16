package readmodel

import (
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func (fixture readModelFixture) exec(t *testing.T, query string, args ...any) {
	t.Helper()
	if _, err := fixture.writer.ExecContext(fixture.ctx, query, args...); err != nil {
		t.Fatal(err)
	}
}

func listAllChats(t *testing.T, fixture readModelFixture, network string, limit int) []Chat {
	t.Helper()
	var chats []Chat
	after := ""
	for pages := 0; ; pages++ {
		if pages > 20 {
			t.Fatal("chat paging did not finish")
		}
		page, err := ListChats(fixture.ctx, fixture.readers, ChatQuery{Network: network, After: after, Limit: limit, UnreadMax: 100, Now: readNow})
		if err != nil {
			t.Fatal(err)
		}
		chats = append(chats, page.Chats...)
		if !page.More {
			return chats
		}
		after = page.Chats[len(page.Chats)-1].Cursor
	}
}

func chatOrderOf(chats []Chat) string {
	names := make([]string, 0, len(chats))
	for _, chat := range chats {
		names = append(names, chat.ConversationID)
	}
	return strings.Join(names, ",")
}

func TestListChatsOrdersBySourceTimeOfTheNewestMessageAcrossPages(t *testing.T) {
	fixture := openReadModelFixture(t)
	// Observation order differs from source time: history arrives late.
	fixture.save(t, whatsAppMessage("recent", "r1", "peer", "recent", 50))
	fixture.save(t, whatsAppMessage("middle", "m1", "peer", "middle", 30))
	fixture.save(t, whatsAppMessage("oldest", "o1", "peer", "oldest", 10))
	fixture.save(t, whatsAppMessage("middle", "m0", "peer", "older history", 5))
	// Equal source times sort by observation, newest first.
	for _, chat := range []string{"tie-a", "tie-b", "tie-c"} {
		fixture.save(t, whatsAppMessage(chat, chat+"-1", "peer", "tied", 20))
	}
	// Chats without a valid source time sort last, by chat key.
	untimed := []string{"untimed-1", "untimed-2"}
	for _, chat := range untimed {
		fixture.save(t, whatsAppMessage(chat, chat, "peer", "x", 60))
		fixture.exec(t, `DELETE FROM local_context_time_index WHERE portal_id=?`, chat)
	}
	if localmatrix.ChatKey("whatsapp", "owner", untimed[1]) > localmatrix.ChatKey("whatsapp", "owner", untimed[0]) {
		untimed[0], untimed[1] = untimed[1], untimed[0]
	}
	want := "recent,middle,tie-c,tie-b,tie-a,oldest," + strings.Join(untimed, ",")
	for _, limit := range []int{1, 2, 3, 100} {
		if got := chatOrderOf(listAllChats(t, fixture, "whatsapp", limit)); got != want {
			t.Fatalf("limit %d chat order %s, want %s", limit, got, want)
		}
	}
	if chats := listAllChats(t, fixture, "instagram", 10); len(chats) != 0 {
		t.Fatalf("another network listed this runtime's chats: %+v", chats)
	}
	for _, cursor := range []string{"no-separator", "bad|" + strings.Repeat("0", 64), "|" + strings.Repeat("g", 64)} {
		if _, err := ListChats(fixture.ctx, fixture.readers, ChatQuery{Network: "whatsapp", After: cursor, Limit: 1, UnreadMax: 1, Now: readNow}); !errors.Is(err, ErrInvalidQuery) {
			t.Fatalf("malformed cursor %q returned %v", cursor, err)
		}
	}
}

func TestListChatsDescribesTitleAvatarNewestMessageAndUnreadCount(t *testing.T) {
	fixture := openReadModelFixture(t)
	avatar := "mxc://" + localmatrix.ServerName + "/" + strings.Repeat("b", 48)
	fixture.exec(t, `INSERT INTO portal(bridge_id,id,receiver,name,avatar_mxc) VALUES (?,?,?,?,?)`,
		localmatrix.WhatsAppBridgeID, "family", "owner", "Family", avatar)
	read := fixture.save(t, whatsAppMessage("family", "f1", "peer", "first", 0))
	var readEvent string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_event WHERE sequence=?`, read).Scan(&readEvent); err != nil {
		t.Fatal(err)
	}
	var roomID string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT room_id FROM local_chat WHERE portal_id='family'`).Scan(&roomID); err != nil {
		t.Fatal(err)
	}
	fixture.exec(t, `INSERT INTO local_room(room_id,name,topic,is_direct,read_event_id) VALUES (?,?,?,?,?)`, roomID, "Family", "", 0, readEvent)
	fixture.save(t, whatsAppMessage("family", "f2", "peer", "unread one", 1))
	fixture.save(t, whatsAppMessage("family", "f3", "owner", "my own reply", 2))
	newest := fixture.save(t, whatsAppMessage("family", "f4", "peer", "unread two", 3))
	for index := range 4 {
		fixture.save(t, whatsAppMessage("busy", "b"+strconv.Itoa(index), "peer", "busy", index-10))
	}
	page, err := ListChats(fixture.ctx, fixture.readers, ChatQuery{Network: "whatsapp", Limit: 10, UnreadMax: 3, Now: readNow})
	if err != nil || len(page.Chats) != 2 {
		t.Fatalf("list chats: %+v, %v", page, err)
	}
	family, busy := page.Chats[0], page.Chats[1]
	if family.ConversationID != "family" || family.ChatKey != localmatrix.ChatKey("whatsapp", "owner", "family") || family.AccountID != "owner" {
		t.Fatalf("chat identity: %+v", family)
	}
	if family.Title == nil || *family.Title != "Family" || family.Avatar == nil || *family.Avatar != avatar {
		t.Fatalf("chat title and avatar: %+v", family)
	}
	if family.LastEvent == nil || family.LastEvent.Sequence != newest || family.LastEvent.Text != "unread two" {
		t.Fatalf("newest message: %+v", family.LastEvent)
	}
	if family.UnreadCount != 2 {
		t.Fatalf("unread after the read marker, excluding own messages = %d, want 2", family.UnreadCount)
	}
	if busy.Title != nil || busy.Avatar != nil || busy.UnreadCount != 3 {
		t.Fatalf("untitled chat without a read marker counts up to the bound: %+v", busy)
	}
}

func TestListChatsIgnoresEditsAndRemovedNewestMessages(t *testing.T) {
	fixture := openReadModelFixture(t)
	first := localmatrix.InboundMessage{Network: "facebook_messenger", AccountID: "owner", PortalID: "edited",
		MessageID: "e1", SenderID: "peer", SourceTime: baseTime, Text: "original"}
	fixture.save(t, first)
	fixture.save(t, localmatrix.InboundMessage{Network: "facebook_messenger", AccountID: "owner", PortalID: "plain",
		MessageID: "p1", SenderID: "peer", SourceTime: baseTime.Add(10 * time.Minute), Text: "later"})
	edit := first
	edit.RevisionID, edit.Text, edit.SourceTime = "messenger_ls_edit:1", "edited much later", baseTime.Add(time.Hour)
	edit.SourceEvidence = &localmatrix.SourceEditEvidence{Family: "messenger_ls_edit", Token: "1"}
	fixture.save(t, edit)
	chats := listAllChats(t, fixture, "facebook_messenger", 10)
	if chatOrderOf(chats) != "plain,edited" {
		t.Fatalf("an edit moved its chat: %s", chatOrderOf(chats))
	}
	if last := chats[1].LastEvent; last == nil || !last.Edited || last.Text != "edited much later" {
		t.Fatalf("newest message lost its edit: %+v", last)
	}

	removal := openReadModelFixture(t)
	removal.save(t, whatsAppMessage("chat", "kept", "peer", "kept", 0))
	gone := removal.save(t, whatsAppMessage("chat", "gone", "peer", "gone", 1))
	var goneEvent string
	if err := removal.writer.QueryRowContext(removal.ctx, `SELECT event_id FROM local_event WHERE sequence=?`, gone).Scan(&goneEvent); err != nil {
		t.Fatal(err)
	}
	if _, err := removal.store.SaveRemoval(removal.ctx, localmatrix.InboundRemoval{Network: "whatsapp", AccountID: "owner",
		PortalID: "chat", ReceiverID: "owner", MessageID: "gone", MappedEventID: goneEvent}); err != nil {
		t.Fatal(err)
	}
	listed := listAllChats(t, removal, "whatsapp", 10)
	if len(listed) != 1 || listed[0].LastEvent == nil || listed[0].LastEvent.MessageID != "kept" || listed[0].UnreadCount != 1 {
		t.Fatalf("a removed newest message stayed the preview or unread: %+v", listed)
	}
}

func TestGetProfilesReturnsKnownRefsInRequestOrder(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.exec(t, `INSERT INTO ghost(bridge_id,id,name,avatar_mxc) VALUES (?,?,?,?),(?,?,?,?),(?,?,?,?)`,
		localmatrix.WhatsAppBridgeID, "alice", "Alice", "mxc://"+localmatrix.ServerName+"/a",
		localmatrix.WhatsAppBridgeID, "bob", "", "",
		localmatrix.BridgeID("instagram"), "carol", "Carol", "")
	profiles, err := GetProfiles(fixture.ctx, fixture.readers, "whatsapp", []string{"bob", "missing", "alice", "bob", "carol"})
	if err != nil || len(profiles) != 2 {
		t.Fatalf("profiles: %+v, %v", profiles, err)
	}
	if profiles[0].UserID != "bob" || profiles[0].Name != nil || profiles[0].Avatar != nil {
		t.Fatalf("blank profile fields are not null: %+v", profiles[0])
	}
	if profiles[1].UserID != "alice" || profiles[1].Name == nil || *profiles[1].Name != "Alice" || profiles[1].Avatar == nil {
		t.Fatalf("profile: %+v", profiles[1])
	}
	if profiles[0].Phone != nil || profiles[1].Phone != nil {
		t.Fatalf("a profile without a tel: identifier has a phone: %+v", profiles)
	}
}

func TestGetProfilesReadsThePhoneFromTheFirstTelIdentifier(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.exec(t, `INSERT INTO ghost(bridge_id,id,name,avatar_mxc,identifiers) VALUES (?,?,?,?,?),(?,?,?,?,?),(?,?,?,?,?)`,
		localmatrix.WhatsAppBridgeID, "60123456789", "", "", `["whatsapp:60123456789","tel:+60123456789","tel:+60000000000"]`,
		localmatrix.WhatsAppBridgeID, "lid-1", "Aisha", "", `[]`,
		localmatrix.WhatsAppBridgeID, "bot", "", "", `[42,"tel"]`)
	profiles, err := GetProfiles(fixture.ctx, fixture.readers, "whatsapp", []string{"60123456789", "lid-1", "bot"})
	if err != nil || len(profiles) != 3 {
		t.Fatalf("profiles: %+v, %v", profiles, err)
	}
	if number := profiles[0]; number.Name != nil || number.Phone == nil || *number.Phone != "+60 12-345 6789" {
		t.Fatalf("a number-only profile: %+v", number)
	}
	if profiles[1].Phone != nil || profiles[2].Phone != nil {
		t.Fatalf("a profile without a tel: identifier has a phone: %+v", profiles[1:])
	}
	if _, err := GetProfiles(fixture.ctx, fixture.readers, "whatsapp", nil); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("empty refs returned %v", err)
	}
}
