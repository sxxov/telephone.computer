package localmatrix

import (
	"slices"
	"strings"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
)

// A rename or new contact info hints the person's direct chats only, found
// through the index the adapter adds to the bridge's portals.
func TestRenamingAPersonHintsOnlyTheirDirectChats(t *testing.T) {
	fixture := newSendStatusFixture(t)
	account := string(fixture.portal.Receiver)
	for _, other := range []string{"201000000001", "201000000002"} {
		portal := database.Portal{BridgeID: fixture.bridge.ID, RoomType: database.RoomTypeDM, OtherUserID: networkid.UserID("lid-" + other),
			PortalKey: networkid.PortalKey{ID: networkid.PortalID(other + "@lid"), Receiver: fixture.portal.Receiver},
			Metadata:  fixture.bridge.Network.GetDBMetaTypes().Portal()}
		if err := fixture.bridge.DB.Portal.Insert(fixture.ctx, &portal); err != nil {
			t.Fatal(err)
		}
	}
	for index, chat := range []string{string(fixture.portal.ID), "201000000001@lid", "201000000002@lid"} {
		if _, err := fixture.store.SaveInbound(fixture.ctx, InboundMessage{Network: "whatsapp", AccountID: account, PortalID: chat,
			ReceiverID: account, MessageID: "message-" + chat, RevisionID: "0", SenderID: "lid-201000000001",
			SourceTime: time.Date(2026, 10, 1, 8, index, 0, 0, time.UTC), Text: "hello"}); err != nil {
			t.Fatal(err)
		}
	}
	var hinted []string
	fixture.store.SetChangeNotifier(func(change LocalChange) { hinted = append(hinted, change.ChatKey) })
	if err := fixture.bridge.Matrix.GhostIntent("lid-201000000001").SetDisplayName(fixture.ctx, "Aisha Rahman"); err != nil {
		t.Fatal(err)
	}
	if err := fixture.bridge.Matrix.BotIntent().SetDisplayName(fixture.ctx, "Bridge bot"); err != nil {
		t.Fatal(err)
	}
	// New contact info, such as a number learned for a hidden person, can
	// retitle their direct chats too.
	if err := fixture.bridge.Matrix.GhostIntent("lid-201000000002").SetExtraProfileMeta(fixture.ctx, nil); err != nil {
		t.Fatal(err)
	}
	if want := []string{ChatKey("whatsapp", account, "201000000001@lid"), ChatKey("whatsapp", account, "201000000002@lid")}; !slices.Equal(hinted, want) {
		t.Fatalf("hinted chats = %v, want %v", hinted, want)
	}
	var name string
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT display_name FROM local_profile WHERE user_id = ?`,
		GhostMXID("lid-201000000001")).Scan(&name); err != nil || name != "Aisha Rahman" {
		t.Fatalf("published name = %q, %v", name, err)
	}

	rows, err := fixture.db.QueryContext(fixture.ctx, "EXPLAIN QUERY PLAN "+directChatsWith, "whatsapp", string(fixture.bridge.ID), "lid-201000000001")
	if err != nil {
		t.Fatal(err)
	}
	var details []string
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		details = append(details, detail)
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	plan := strings.Join(details, "\n")
	if !strings.Contains(plan, "SEARCH p USING INDEX telephone_computer_portal_dm_peer (bridge_id=? AND other_user_id=?)") ||
		!strings.Contains(plan, "SEARCH c USING INDEX sqlite_autoindex_local_chat_2 (network=? AND account_id=? AND portal_id=? AND receiver_id=?)") {
		t.Fatalf("direct chat lookup does not seek by person:\n%s", plan)
	}
}

// Direct media (M3d): a source media is minted one handle however often the
// bridge converts it, and a new avatar hints the chats that show it: a
// person's direct chats, and a room's own chat, once what the read model
// reads is committed.
func TestNewAvatarsHintTheChatsThatShowThemUnderOneHandlePerMedia(t *testing.T) {
	fixture := newSendStatusFixture(t)
	account := string(fixture.portal.Receiver)
	direct := database.Portal{BridgeID: fixture.bridge.ID, RoomType: database.RoomTypeDM, OtherUserID: "lid-201000000001",
		PortalKey: networkid.PortalKey{ID: "201000000001@lid", Receiver: fixture.portal.Receiver},
		Metadata:  fixture.bridge.Network.GetDBMetaTypes().Portal()}
	if err := fixture.bridge.DB.Portal.Insert(fixture.ctx, &direct); err != nil {
		t.Fatal(err)
	}
	for index, chat := range []string{string(fixture.portal.ID), "201000000001@lid"} {
		if _, err := fixture.store.SaveInbound(fixture.ctx, InboundMessage{Network: "whatsapp", AccountID: account, PortalID: chat,
			ReceiverID: account, MessageID: "message-" + chat, RevisionID: "0", SenderID: "lid-201000000001",
			SourceTime: time.Date(2026, 10, 1, 8, index, 0, 0, time.UTC), Text: "hello"}); err != nil {
			t.Fatal(err)
		}
	}
	matrix := fixture.bridge.Matrix
	face, err := matrix.GenerateContentURI(fixture.ctx, networkid.MediaID("avatar:face"))
	if err != nil {
		t.Fatal(err)
	}
	again, err := matrix.GenerateContentURI(fixture.ctx, networkid.MediaID("avatar:face"))
	if err != nil || again != face {
		t.Fatalf("the same media minted %q, then %q (%v)", face, again, err)
	}
	crest, err := matrix.GenerateContentURI(fixture.ctx, networkid.MediaID("avatar:crest"))
	if err != nil || crest == face {
		t.Fatalf("another media minted %q (%v)", crest, err)
	}
	var hinted []string
	fixture.store.SetChangeNotifier(func(change LocalChange) { hinted = append(hinted, change.ChatKey) })
	if err := matrix.GhostIntent("lid-201000000001").SetAvatarURL(fixture.ctx, face); err != nil {
		t.Fatal(err)
	}
	room := matrix.GenerateDeterministicRoomID(fixture.portal)
	if _, err := matrix.BotIntent().SendState(fixture.ctx, room, event.StateRoomAvatar, "",
		&event.Content{Parsed: &event.RoomAvatarEventContent{URL: crest}}, time.Now()); err != nil {
		t.Fatal(err)
	}
	// Other room state hints nothing.
	if _, err := matrix.BotIntent().SendState(fixture.ctx, room, event.StateTopic, "",
		&event.Content{Parsed: &event.TopicEventContent{Topic: "lunch"}}, time.Now()); err != nil {
		t.Fatal(err)
	}
	if want := []string{ChatKey("whatsapp", account, "201000000001@lid"), ChatKey("whatsapp", account, string(fixture.portal.ID))}; !slices.Equal(hinted, want) {
		t.Fatalf("hinted chats = %v, want %v", hinted, want)
	}
	var avatar string
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT avatar_uri FROM local_profile WHERE user_id = ?`,
		GhostMXID("lid-201000000001")).Scan(&avatar); err != nil || avatar != string(face) {
		t.Fatalf("published avatar = %q, %v", avatar, err)
	}
}
