package readmodel

import (
	"testing"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

const ourJID = "15550100001:1@s.whatsapp.net"

// whatsAppPortal inserts a portal as bridgev2 stores a WhatsApp chat: a
// direct chat has no name of its own and names the other person; a group
// has the name the source gave it.
func (fixture readModelFixture) whatsAppPortal(t *testing.T, id, name, otherUser string) {
	t.Helper()
	if otherUser == "" {
		fixture.exec(t, `INSERT INTO portal(bridge_id,id,receiver,name,avatar_mxc,name_is_custom) VALUES (?,?,'owner',?,'',true)`,
			localmatrix.WhatsAppBridgeID, id, name)
		return
	}
	fixture.exec(t, `INSERT INTO portal(bridge_id,id,receiver,name,avatar_mxc,other_user_id,name_is_custom,room_type)
		VALUES (?,?,'owner',?,'',?,?,'dm')`, localmatrix.WhatsAppBridgeID, id, name, otherUser, name != "")
}

// whatsAppGhost inserts a source user as the bridge leaves them: the ghost
// row, and the local profile it published the name to.
func (fixture readModelFixture) whatsAppGhost(t *testing.T, id, name, identifiers string) {
	t.Helper()
	fixture.exec(t, `INSERT INTO ghost(bridge_id,id,name,avatar_mxc,identifiers) VALUES (?,?,?,'',?)`,
		localmatrix.WhatsAppBridgeID, id, name, identifiers)
	fixture.exec(t, `INSERT INTO local_profile(user_id, display_name) VALUES (?, ?)`,
		string(localmatrix.GhostMXID(networkid.UserID(id))), name)
}

// whatsAppStore adds whatsmeow's tables with one linked account.
func (fixture readModelFixture) whatsAppStore(t *testing.T) {
	t.Helper()
	fixture.exec(t, whatsmeowTablesForTest)
	fixture.exec(t, `INSERT INTO whatsmeow_device(jid) VALUES (?)`, ourJID)
}

// contact writes one whatsmeow contact field as whatsmeow does: an upsert of
// that column only.
func (fixture readModelFixture) contact(t *testing.T, account, jid, column, value string) {
	t.Helper()
	fixture.exec(t, `INSERT INTO whatsmeow_contacts(our_jid, their_jid, `+column+`) VALUES (?, ?, ?)
		ON CONFLICT (our_jid, their_jid) DO UPDATE SET `+column+` = excluded.`+column, account, jid, value)
}

func chatTitles(t *testing.T, fixture readModelFixture) (map[string]string, map[string]string) {
	t.Helper()
	titles, notes := map[string]string{}, map[string]string{}
	for _, chat := range listAllChats(t, fixture, "whatsapp", 2) {
		titles[chat.ConversationID] = "<none>"
		if chat.Title != nil {
			titles[chat.ConversationID] = *chat.Title
		}
		if chat.TitleNote != nil {
			notes[chat.ConversationID] = *chat.TitleNote
		}
	}
	return titles, notes
}

func expectTitles(t *testing.T, fixture readModelFixture, want map[string]string, wantNotes map[string]string) {
	t.Helper()
	titles, notes := chatTitles(t, fixture)
	for chat, title := range want {
		if titles[chat] != title || notes[chat] != wantNotes[chat] {
			t.Errorf("chat %s title = %q (note %q), want %q (note %q)", chat, titles[chat], notes[chat], title, wantNotes[chat])
		}
	}
}

// Direct chats are titled the way WhatsApp names people (C122).
func TestListChatsTitlesDirectChatsTheWayWhatsAppNamesPeople(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.whatsAppStore(t)
	chats := []struct{ id, name, peer string }{
		{"120363000000000101@g.us", "Project Falcon", ""}, {"201000000001@lid", "", "lid-201000000001"},
		{"15550100006@s.whatsapp.net", "", "15550100006"}, {"201000000003@lid", "", "lid-201000000003"},
		{"201000000005@lid", "", "lid-201000000005"}, {"201000000009@lid", "", "lid-201000000009"},
		{"201000000004@lid", "Mum", "lid-201000000004"},
	}
	for _, chat := range chats {
		fixture.whatsAppPortal(t, chat.id, chat.name, chat.peer)
	}
	// A direct chat stored before the bridge recorded the other person.
	fixture.exec(t, `INSERT INTO portal(bridge_id,id,receiver,name,avatar_mxc,room_type) VALUES (?,?,'owner','','','dm')`,
		localmatrix.WhatsAppBridgeID, "201000000007@lid")
	// Ghost names are the name template's single string; whatsmeow's own
	// fields name people instead.
	for id, name := range map[string]string{"lid-201000000001": "Aisha Rahman", "15550100006": "Ben", "lid-201000000003": "Mei",
		"lid-201000000005": "Lychee Studio", "lid-201000000009": "", "lid-201000000004": "Siti Aminah"} {
		fixture.whatsAppGhost(t, id, name, `null`)
	}
	fixture.exec(t, `INSERT INTO whatsmeow_lid_map(lid, pn) VALUES ('201000000001', '60123456789')`)
	fixture.contact(t, ourJID, "60123456789@s.whatsapp.net", "full_name", "Aisha Rahman")
	fixture.contact(t, ourJID, "201000000001@lid", "push_name", "Aisha")
	fixture.contact(t, ourJID, "15550100006@s.whatsapp.net", "push_name", "Ben")
	fixture.contact(t, ourJID, "201000000003@lid", "push_name", "Mei")
	fixture.contact(t, ourJID, "201000000005@lid", "business_name", "Lychee Studio")
	fixture.contact(t, ourJID, "201000000005@lid", "push_name", "Lychee")
	fixture.save(t, whatsAppMessage("201000000007@lid", "m-unknown", "lid-201000000002", "hello", 0))
	for index, chat := range chats {
		fixture.save(t, whatsAppMessage(chat.id, "m"+chat.id, "lid-201000000002", "hello", index+1))
	}
	expectTitles(t, fixture, map[string]string{
		"120363000000000101@g.us":    "Project Falcon",
		"201000000001@lid":           "Aisha Rahman",
		"15550100006@s.whatsapp.net": "+1 555-010-0006 ~Ben",
		"201000000003@lid":           "~Mei",
		"201000000005@lid":           "Lychee Studio",
		"201000000009@lid":           "lid-…0009",
		"201000000004@lid":           "Mum",
		"201000000007@lid":           "<none>",
	}, map[string]string{"15550100006@s.whatsapp.net": "~Ben"})

	// Renames reach the titles at the next read: a new push name, a number
	// learned for a hidden person with the name the user saved for it, and a
	// saved first name.
	fixture.contact(t, ourJID, "15550100006@s.whatsapp.net", "push_name", "Benjamin")
	fixture.exec(t, `INSERT INTO whatsmeow_lid_map(lid, pn) VALUES ('201000000003', '60198765432')`)
	fixture.contact(t, ourJID, "60198765432@s.whatsapp.net", "full_name", "Mei Ling")
	fixture.contact(t, ourJID, "201000000005@lid", "first_name", "Lee")
	expectTitles(t, fixture, map[string]string{
		"15550100006@s.whatsapp.net": "+1 555-010-0006 ~Benjamin",
		"201000000003@lid":           "Mei Ling",
		"201000000005@lid":           "Lee",
	}, map[string]string{"15550100006@s.whatsapp.net": "~Benjamin"})

	page, err := SearchMessages(fixture.ctx, fixture.readers, SearchQuery{Network: "whatsapp", Text: "hello", Limit: 20, ScanMax: 40})
	if err != nil || len(page.Matches) != len(chats)+1 {
		t.Fatalf("search: %+v, %v", page, err)
	}
	titles, _ := chatTitles(t, fixture)
	for _, match := range page.Matches {
		got := "<none>"
		if match.Title != nil {
			got = *match.Title
		}
		if got != titles[match.ConversationID] {
			t.Errorf("search match in %s has title %q, want %q", match.ConversationID, got, titles[match.ConversationID])
		}
	}
}

// A person's two JIDs merge as mautrix-whatsapp merges them, across every
// linked account.
func TestGetProfilesMergesAPersonsJIDsAcrossAccounts(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.whatsAppStore(t)
	other := "15550100009:2@s.whatsapp.net"
	fixture.exec(t, `INSERT INTO whatsmeow_device(jid) VALUES (?)`, other)
	for _, id := range []string{"lid-201000000001", "60111111111", "lid-201000000008"} {
		fixture.whatsAppGhost(t, id, "template name", `["tel:+15559999999"]`)
	}
	fixture.exec(t, `INSERT INTO whatsmeow_lid_map(lid, pn) VALUES ('201000000001', '60123456789'), ('201000000002', '60111111111')`)
	// The phone-number contact's push name wins a conflict.
	fixture.contact(t, ourJID, "201000000001@lid", "push_name", "Aish")
	fixture.contact(t, ourJID, "60123456789@s.whatsapp.net", "push_name", "Aisha R")
	fixture.contact(t, other, "60123456789@s.whatsapp.net", "full_name", "Aisha Rahman")
	// A hidden JID's saved name does not name its phone-number twin.
	fixture.contact(t, ourJID, "201000000002@lid", "full_name", "Not saved for the number")
	fixture.contact(t, ourJID, "201000000002@lid", "push_name", "Zed")
	profiles, err := GetProfiles(fixture.ctx, fixture.readers, "whatsapp", []string{"lid-201000000001", "60111111111", "lid-201000000008"})
	if err != nil || len(profiles) != 3 {
		t.Fatalf("profiles: %+v, %v", profiles, err)
	}
	aisha, zed, hidden := profiles[0], profiles[1], profiles[2]
	if trimmed(aisha.Name) != "Aisha Rahman" || trimmed(aisha.PushName) != "Aisha R" || trimmed(aisha.Phone) != "+60 12-345 6789" {
		t.Fatalf("merged profile: %+v", aisha)
	}
	if zed.Name != nil || trimmed(zed.PushName) != "Zed" || trimmed(zed.Phone) != "+60 11-111 1111" {
		t.Fatalf("number with a hidden twin: %+v", zed)
	}
	// With no number whatsmeow knows, the source's tel: identifier stands.
	if hidden.Name != nil || hidden.PushName != nil || trimmed(hidden.Phone) != "+1 555-999-9999" {
		t.Fatalf("hidden person: %+v", hidden)
	}
}

// A direct chat shows the other person's avatar, as it shows their name; a
// group, or a direct chat the user named, shows its own. Both read what the
// bridge publishes before it saves the ghost or portal row, which the local
// adapter hints: the local profile, and the room's avatar state.
func TestListChatsGivesDirectChatsTheOtherPersonsAvatar(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.whatsAppStore(t)
	chats := []struct{ id, name, peer string }{
		{"120363000000000101@g.us", "Project Falcon", ""}, {"201000000001@lid", "", "lid-201000000001"},
		{"201000000004@lid", "Mum", "lid-201000000004"}, {"201000000003@lid", "", "lid-201000000003"},
	}
	for index, chat := range chats {
		fixture.whatsAppPortal(t, chat.id, chat.name, chat.peer)
		fixture.exec(t, `UPDATE portal SET avatar_mxc = ? WHERE id = ?`, "mxc://telephone.local/portal-"+chat.id, chat.id)
		fixture.save(t, whatsAppMessage(chat.id, "m"+chat.id, "lid-201000000002", "hello", index))
	}
	for _, id := range []string{"lid-201000000001", "lid-201000000004", "lid-201000000003"} {
		fixture.whatsAppGhost(t, id, "", `null`)
	}
	// The bridge sets a person's avatar on the local profile, then saves
	// the ghost row.
	ghostAvatar := func(id, avatar string) {
		fixture.exec(t, `UPDATE local_profile SET avatar_uri = ? WHERE user_id = ?`, avatar, string(localmatrix.GhostMXID(networkid.UserID(id))))
	}
	// The bridge sends a room's avatar state, then saves the portal row.
	fixture.exec(t, `UPDATE portal SET mxid = '!falcon:telephone.computer.local' WHERE id = '120363000000000101@g.us'`)
	fixture.exec(t, `INSERT INTO local_room(room_id, name, topic, is_direct) VALUES ('!falcon:telephone.computer.local', '', '', 0)`)
	roomAvatar := func(content string) {
		fixture.exec(t, `INSERT INTO local_room_state(room_id, event_type, state_key, event_id, content, source_time)
			VALUES ('!falcon:telephone.computer.local', 'm.room.avatar', '', ?, ?, '')
			ON CONFLICT(room_id, event_type, state_key) DO UPDATE SET event_id=excluded.event_id, content=excluded.content`,
			"$"+content, content)
	}
	ghostAvatar("lid-201000000001", "mxc://telephone.local/aisha")
	ghostAvatar("lid-201000000004", "mxc://telephone.local/siti")
	expectAvatars := func(want map[string]string) {
		t.Helper()
		for _, chat := range listAllChats(t, fixture, "whatsapp", 2) {
			got := "<none>"
			if chat.Avatar != nil {
				got = *chat.Avatar
			}
			if got != want[chat.ConversationID] {
				t.Errorf("chat %s avatar = %q, want %q", chat.ConversationID, got, want[chat.ConversationID])
			}
		}
	}
	expectAvatars(map[string]string{
		"120363000000000101@g.us": "mxc://telephone.local/portal-120363000000000101@g.us",
		"201000000001@lid":        "mxc://telephone.local/aisha",
		"201000000004@lid":        "mxc://telephone.local/portal-201000000004@lid",
		// The person has no avatar; the chat has none of its own to show.
		"201000000003@lid": "<none>",
	})
	// A new avatar shows at the next read, as a new name does, before the
	// bridge saves the ghost or portal row.
	ghostAvatar("lid-201000000001", "mxc://telephone.local/aisha-2")
	ghostAvatar("lid-201000000003", "mxc://telephone.local/mei")
	roomAvatar(`{"url":"mxc://telephone.local/falcon-2"}`)
	expectAvatars(map[string]string{
		"120363000000000101@g.us": "mxc://telephone.local/falcon-2",
		"201000000001@lid":        "mxc://telephone.local/aisha-2",
		"201000000004@lid":        "mxc://telephone.local/portal-201000000004@lid",
		"201000000003@lid":        "mxc://telephone.local/mei",
	})
	// A removed avatar shows none at once.
	roomAvatar(`{}`)
	ghostAvatar("lid-201000000001", "")
	expectAvatars(map[string]string{
		"120363000000000101@g.us": "<none>",
		"201000000001@lid":        "<none>",
		"201000000004@lid":        "mxc://telephone.local/portal-201000000004@lid",
		"201000000003@lid":        "mxc://telephone.local/mei",
	})
}
