package readmodel

import (
	"testing"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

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
	fixture.publishName(t, id, name)
}

func (fixture readModelFixture) publishName(t *testing.T, id, name string) {
	t.Helper()
	fixture.exec(t, `INSERT INTO local_profile(user_id, display_name) VALUES (?, ?)
		ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name`,
		string(localmatrix.GhostMXID(networkid.UserID(id))), name)
}

func chatTitles(t *testing.T, fixture readModelFixture) map[string]string {
	t.Helper()
	titles := map[string]string{}
	for _, chat := range listAllChats(t, fixture, "whatsapp", 2) {
		titles[chat.ConversationID] = "<none>"
		if chat.Title != nil {
			titles[chat.ConversationID] = *chat.Title
		}
	}
	return titles
}

func TestListChatsTitlesADirectChatByTheOtherPersonNameThenPhoneThenShortID(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.whatsAppPortal(t, "120363000000000101@g.us", "Project Falcon", "")
	fixture.whatsAppPortal(t, "201000000001@lid", "", "lid-201000000001")
	fixture.whatsAppPortal(t, "15550100002@s.whatsapp.net", "", "15550100002")
	fixture.whatsAppPortal(t, "201000000009@lid", "", "lid-201000000009")
	fixture.whatsAppPortal(t, "201000000004@lid", "Mum", "lid-201000000004")
	// A direct chat stored before the bridge recorded the other person.
	fixture.exec(t, `INSERT INTO portal(bridge_id,id,receiver,name,avatar_mxc,room_type) VALUES (?,?,'owner','','','dm')`,
		localmatrix.WhatsAppBridgeID, "201000000007@lid")
	fixture.whatsAppGhost(t, "lid-201000000001", "Aisha", `["tel:+15550100001"]`)
	fixture.whatsAppGhost(t, "15550100002", "", `["tel:+15550100002"]`)
	fixture.whatsAppGhost(t, "lid-201000000009", "", `null`)
	fixture.whatsAppGhost(t, "lid-201000000004", "Siti Aminah", `null`)
	// A group member named like a chat must not rename the group.
	fixture.whatsAppGhost(t, "lid-201000000002", "Project Falcon (Ben)", `null`)
	for index, chat := range []string{"120363000000000101@g.us", "201000000001@lid", "15550100002@s.whatsapp.net",
		"201000000009@lid", "201000000004@lid", "201000000007@lid"} {
		fixture.save(t, whatsAppMessage(chat, "m"+chat, "lid-201000000002", "hello", index))
	}
	want := map[string]string{
		"120363000000000101@g.us":    "Project Falcon",
		"201000000001@lid":           "Aisha",
		"15550100002@s.whatsapp.net": "+15550100002",
		"201000000009@lid":           "lid-…0009",
		// A chat with a name of its own keeps it.
		"201000000004@lid": "Mum",
		"201000000007@lid": "<none>",
	}
	titles := chatTitles(t, fixture)
	for chat, title := range want {
		if titles[chat] != title {
			t.Errorf("chat %s title = %q, want %q", chat, titles[chat], title)
		}
	}

	// Renames: the published name wins over the ghost row the bridge has
	// not saved yet, and a number-only person who sets a name is named.
	fixture.publishName(t, "lid-201000000001", "Aisha Rahman")
	fixture.publishName(t, "15550100002", "Daniel Wong")
	fixture.publishName(t, "lid-201000000009", "  ")
	titles = chatTitles(t, fixture)
	for chat, title := range map[string]string{"201000000001@lid": "Aisha Rahman", "15550100002@s.whatsapp.net": "Daniel Wong",
		"201000000009@lid": "lid-…0009", "120363000000000101@g.us": "Project Falcon"} {
		if titles[chat] != title {
			t.Errorf("after renames, chat %s title = %q, want %q", chat, titles[chat], title)
		}
	}
	page, err := SearchMessages(fixture.ctx, fixture.readers, SearchQuery{Network: "whatsapp", Text: "hello", Limit: 10, ScanMax: 40})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Matches) != len(titles) {
		t.Fatalf("search matches = %d, want %d", len(page.Matches), len(titles))
	}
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

func TestPersonLabelShortensLongIDsByCharacter(t *testing.T) {
	for id, want := range map[string]string{"short-id": "short-id", "123456789012": "123456789012",
		"lid-201000000001": "lid-…0001", "名字名字名字名字名字名字名字": "名字名字…名字名字"} {
		if got := personLabel(id, Profile{}); got != want {
			t.Errorf("personLabel(%q) = %q, want %q", id, got, want)
		}
	}
}
