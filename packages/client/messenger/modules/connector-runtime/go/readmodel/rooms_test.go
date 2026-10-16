package readmodel

import (
	"errors"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// room gives a chat the room row the bridge creates for it and returns the
// room's id; mute is when the source's mute ends, or "" for none.
func (fixture readModelFixture) room(t *testing.T, portal, mute string) string {
	t.Helper()
	var roomID string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT room_id FROM local_chat WHERE portal_id=?`, portal).Scan(&roomID); err != nil {
		t.Fatal(err)
	}
	fixture.exec(t, `INSERT INTO local_room(room_id,name,topic,is_direct,mute_until) VALUES (?,?,?,0,?)`, roomID, portal, "", mute)
	return roomID
}

func (fixture readModelFixture) member(t *testing.T, roomID, user, membership string) {
	t.Helper()
	fixture.exec(t, `INSERT INTO local_room_member(room_id,user_id,membership) VALUES (?,?,?)`, roomID, user, membership)
}

func chatOf(t *testing.T, chats []Chat, conversation string) Chat {
	t.Helper()
	for _, chat := range chats {
		if chat.ConversationID == conversation {
			return chat
		}
	}
	t.Fatalf("no chat %s in %s", conversation, chatOrderOf(chats))
	return Chat{}
}

func TestListChatsTypesChatsAndLabelsTheNewestSenderOfGroups(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.whatsAppPortal(t, "falcon@g.us", "Project Falcon", "")
	fixture.whatsAppPortal(t, "own@g.us", "Mine", "")
	fixture.whatsAppPortal(t, "number@g.us", "Numbers", "")
	fixture.whatsAppPortal(t, "stranger@g.us", "Strangers", "")
	fixture.whatsAppPortal(t, "dm@lid", "", "peer-1")
	fixture.whatsAppGhost(t, "wei", "Wei Jie", `null`)
	fixture.whatsAppGhost(t, "peer-1", "Mum", `null`)
	fixture.whatsAppGhost(t, "60123456789", "", `["tel:+60123456789"]`)
	// A chat whose portal the bridge has not saved is not known to be a group.
	fixture.save(t, whatsAppMessage("bare@lid", "m", "wei", "hi", 1))
	fixture.save(t, whatsAppMessage("falcon@g.us", "m1", "owner", "earlier", 1))
	fixture.save(t, whatsAppMessage("falcon@g.us", "m2", "wei", "later", 2))
	fixture.save(t, whatsAppMessage("own@g.us", "m1", "wei", "earlier", 1))
	fixture.save(t, whatsAppMessage("own@g.us", "m2", "owner", "later", 2))
	fixture.save(t, whatsAppMessage("number@g.us", "m1", "60123456789", "hello", 3))
	fixture.save(t, whatsAppMessage("stranger@g.us", "m1", "stranger-0000000001", "hello", 4))
	fixture.save(t, whatsAppMessage("dm@lid", "m1", "peer-1", "hello", 5))
	chats := listAllChats(t, fixture, "whatsapp", 3)
	type want struct {
		group  bool
		sender string
	}
	for chat, expected := range map[string]want{
		"falcon@g.us": {true, "Wei Jie"}, "own@g.us": {true, ""}, "number@g.us": {true, "+60 12-345 6789"},
		"stranger@g.us": {true, "stra…0001"}, "dm@lid": {false, ""}, "bare@lid": {false, ""},
	} {
		got := chatOf(t, chats, chat)
		sender := ""
		if got.LastSender != nil {
			sender = *got.LastSender
		}
		if got.Group != expected.group || sender != expected.sender {
			t.Errorf("%s: group=%v sender=%q, want group=%v sender=%q", chat, got.Group, sender, expected.group, expected.sender)
		}
	}
}

func TestListChatsCountsAGroupsJoinedPeople(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.whatsAppPortal(t, "club@g.us", "Club", "")
	fixture.whatsAppPortal(t, "quiet@g.us", "Quiet", "")
	fixture.whatsAppPortal(t, "dm@lid", "", "peer-1")
	fixture.whatsAppPortal(t, "unlisted@g.us", "Unlisted", "")
	for index, chat := range []string{"club@g.us", "quiet@g.us", "dm@lid", "unlisted@g.us"} {
		fixture.save(t, whatsAppMessage(chat, "m", "wei", "hi", index))
	}
	club := fixture.room(t, "club@g.us", "")
	for user, membership := range map[string]string{string(localmatrix.BotUserID): "join", string(localmatrix.OwnerID): "join",
		"@ghost_a:" + localmatrix.ServerName: "join", "@ghost_b:" + localmatrix.ServerName: "join",
		"@ghost_c:" + localmatrix.ServerName: "invite", "@ghost_d:" + localmatrix.ServerName: "leave"} {
		fixture.member(t, club, user, membership)
	}
	quiet := fixture.room(t, "quiet@g.us", "")
	fixture.member(t, quiet, string(localmatrix.BotUserID), "join")
	direct := fixture.room(t, "dm@lid", "")
	fixture.member(t, direct, string(localmatrix.OwnerID), "join")
	fixture.member(t, direct, "@ghost_a:"+localmatrix.ServerName, "join")
	chats := listAllChats(t, fixture, "whatsapp", 10)
	if members := chatOf(t, chats, "club@g.us").Members; members == nil || *members != 3 {
		t.Fatalf("members of a group with the bot, the user, two joined and two others: %v, want 3", members)
	}
	for _, chat := range []string{"quiet@g.us", "dm@lid", "unlisted@g.us"} {
		if members := chatOf(t, chats, chat).Members; members != nil {
			t.Errorf("%s members = %d, want unknown", chat, *members)
		}
	}
}

func TestListChatsReportsMuteStateAndCountsMutedChats(t *testing.T) {
	fixture := openReadModelFixture(t)
	mutes := map[string]string{
		"until-later@g.us": "2026-10-02T08:00:00.123456789Z", "until-past@g.us": "2026-10-02T07:59:59Z",
		"forever@g.us": "9999-12-31T23:59:59Z", "unmuted@g.us": "2024-01-01T00:00:00Z", "never@g.us": "",
	}
	index := 0
	for chat, mute := range mutes {
		fixture.whatsAppPortal(t, chat, chat, "")
		fixture.save(t, whatsAppMessage(chat, "m", "wei", "hi", index))
		fixture.room(t, chat, mute)
		index++
	}
	fixture.save(t, whatsAppMessage("no-room@g.us", "m", "wei", "hi", index))
	fixture.save(t, localmatrix.InboundMessage{Network: "instagram", AccountID: "owner", PortalID: "other-network", MessageID: "m",
		SenderID: "wei", SourceTime: baseTime, Text: "hi"})
	fixture.exec(t, `UPDATE local_room SET mute_until='2026-10-03T00:00:00Z' WHERE room_id IN (SELECT room_id FROM local_chat WHERE network='instagram')`)
	chats := listAllChats(t, fixture, "whatsapp", 10)
	for chat, muted := range map[string]bool{"until-later@g.us": true, "until-past@g.us": false, "forever@g.us": true,
		"unmuted@g.us": false, "never@g.us": false, "no-room@g.us": false} {
		if got := chatOf(t, chats, chat).Muted; got != muted {
			t.Errorf("%s muted = %v, want %v", chat, got, muted)
		}
	}
	if count, err := CountMutedChats(fixture.ctx, fixture.readers, "whatsapp", readNow); err != nil || count != 2 {
		t.Fatalf("muted chats = %d, %v, want 2", count, err)
	}
	if count, err := CountMutedChats(fixture.ctx, fixture.readers, "whatsapp", readNow.Add(time.Second)); err != nil || count != 1 {
		t.Fatalf("muted chats a second later = %d, %v, want 1 (one mute ended)", count, err)
	}
	if count, err := CountMutedChats(fixture.ctx, fixture.readers, "facebook_messenger", readNow); err != nil || count != 0 {
		t.Fatalf("muted chats of a network with none = %d, %v", count, err)
	}
	if _, err := CountMutedChats(fixture.ctx, fixture.readers, "whatsapp", time.Time{}); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("a count without a time returned %v", err)
	}
	if _, err := ListChats(fixture.ctx, fixture.readers, ChatQuery{Network: "whatsapp", Limit: 1, UnreadMax: 1}); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("a chat list without a time returned %v", err)
	}
}
