package mobile

import (
	"context"
	"encoding/json"
	"maps"
	"slices"
	"testing"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/util/ptr"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

// syncWhatsAppGhost updates a source user as WhatsApp and
// mautrix-whatsapp do: whatsmeow stores the contact's names (and, for a
// hidden JID with a known number, the LID map) before the rename event, then
// syncGhost gives the bridge the template's one name and a tel: identifier.
func syncWhatsAppGhost(t *testing.T, runtime *Runtime, jid types.JID, phone string, contact types.ContactInfo) {
	t.Helper()
	ctx := context.Background()
	for column, value := range map[string]string{"full_name": contact.FullName, "first_name": contact.FirstName,
		"push_name": contact.PushName, "business_name": contact.BusinessName} {
		whatsAppContact(t, runtime, jid.String(), column, value)
	}
	if jid.Server == types.HiddenUserServer && phone != "" {
		if _, err := runtime.db.ExecContext(ctx, `INSERT OR REPLACE INTO whatsmeow_lid_map(lid, pn) VALUES (?, ?)`,
			jid.User, phone[1:]); err != nil {
			t.Fatal(err)
		}
	}
	ghost, err := runtime.bridge.GetGhostByID(ctx, waid.MakeUserID(jid))
	if err != nil {
		t.Fatal(err)
	}
	info := &bridgev2.UserInfo{Name: ptr.Ptr(runtime.whatsAppSource.Config.FormatDisplayname(jid, phone, contact)), IsBot: ptr.Ptr(false)}
	if phone != "" {
		info.Identifiers = []string{"tel:" + phone}
	}
	ghost.UpdateInfo(ctx, info)
}

func chatTitlesByConversation(t *testing.T, runtime *Runtime) map[string]string {
	t.Helper()
	chats := callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 10}))
	titles := map[string]string{}
	for _, chat := range chats.Chats {
		titles[chat.ConversationID] = "<none>"
		if chat.Title != nil {
			titles[chat.ConversationID] = *chat.Title
		}
	}
	return titles
}

func takeChangedChats(t *testing.T, runtime *Runtime) []string {
	t.Helper()
	var keys []string
	for {
		encoded, err := runtime.TakeLocalChange(runtime.connectionID, runtime.generation)
		if err != nil {
			t.Fatal(err)
		}
		if encoded == "" {
			slices.Sort(keys)
			return keys
		}
		var change localChange
		if err := json.Unmarshal([]byte(encoded), &change); err != nil {
			t.Fatal(err)
		}
		keys = append(keys, change.ChatKeys...)
	}
}

// Portals, ghosts and whatsmeow contacts as WhatsApp leaves them: a direct
// chat has no name and names the other person, whom the app names the way
// WhatsApp does (C122).
func TestDirectChatTitlesFollowTheOtherPersonOnWhatsApp(t *testing.T) {
	runtime := openReadModelRuntime(t, "whatsapp")
	ctx := context.Background()
	group, aisha, number, mei, unknown := "120363000000000101@g.us", "201000000001@lid", "15550100002@s.whatsapp.net",
		"201000000003@lid", "201000000009@lid"
	for index, portal := range []database.Portal{
		{PortalKey: networkid.PortalKey{ID: networkid.PortalID(group)}, Name: "Project Falcon", NameIsCustom: true},
		{PortalKey: networkid.PortalKey{ID: networkid.PortalID(aisha)}, OtherUserID: "lid-201000000001", RoomType: database.RoomTypeDM},
		{PortalKey: networkid.PortalKey{ID: networkid.PortalID(number)}, OtherUserID: "15550100002", RoomType: database.RoomTypeDM},
		{PortalKey: networkid.PortalKey{ID: networkid.PortalID(mei)}, OtherUserID: "lid-201000000003", RoomType: database.RoomTypeDM},
		{PortalKey: networkid.PortalKey{ID: networkid.PortalID(unknown)}, OtherUserID: "lid-201000000009", RoomType: database.RoomTypeDM},
	} {
		portal.BridgeID, portal.Receiver, portal.Metadata = runtime.bridge.ID, "account", runtime.bridge.Network.GetDBMetaTypes().Portal()
		if err := runtime.bridge.DB.Portal.Insert(ctx, &portal); err != nil {
			t.Fatal(err)
		}
		saveReadModelMessage(t, runtime, string(portal.ID), "message-"+string(portal.ID), "hello", index)
	}
	aishaJID, numberJID := types.NewJID("201000000001", types.HiddenUserServer), types.NewJID("15550100002", types.DefaultUserServer)
	meiJID := types.NewJID("201000000003", types.HiddenUserServer)
	syncWhatsAppGhost(t, runtime, aishaJID, "+15550100001", types.ContactInfo{FullName: "Aisha Rahman", PushName: "Aisha"})
	syncWhatsAppGhost(t, runtime, numberJID, "+15550100002", types.ContactInfo{})
	syncWhatsAppGhost(t, runtime, meiJID, "", types.ContactInfo{PushName: "Mei"})
	syncWhatsAppGhost(t, runtime, types.NewJID("201000000009", types.HiddenUserServer), "", types.ContactInfo{})
	want := map[string]string{group: "Project Falcon", aisha: "Aisha Rahman", number: "+1 555-010-0002", mei: "~Mei", unknown: "lid-…0009"}
	if got := chatTitlesByConversation(t, runtime); !maps.Equal(got, want) {
		t.Fatalf("titles = %v, want %v", got, want)
	}
	profiles := callNative[getProfilesResponse](t, runtime, "getProfiles", nativeRequest(t, runtime, map[string]any{"refs": []string{"lid-201000000001"}}))
	if len(profiles.Profiles) != 1 || profiles.Profiles[0].Phone == nil || *profiles.Profiles[0].Phone != "+1 555-010-0001" ||
		profiles.Profiles[0].PushName == nil || *profiles.Profiles[0].PushName != "Aisha" {
		t.Fatalf("profiles = %+v", profiles)
	}

	// Renames hint the person's direct chat only, and the read that hint
	// prompts already sees the new title.
	takeChangedChats(t, runtime)
	var hinted []string
	runtime.store.SetChangeNotifier(func(change localmatrix.LocalChange) {
		titles := chatTitlesByConversation(t, runtime)
		hinted = append(hinted, titles[aisha]+"|"+titles[number]+"|"+titles[mei])
		runtime.recordLocalChange(change)
	})
	syncWhatsAppGhost(t, runtime, aishaJID, "+15550100001", types.ContactInfo{FullName: "Aisha R.", PushName: "Aisha"})
	syncWhatsAppGhost(t, runtime, numberJID, "+15550100002", types.ContactInfo{PushName: "Ben"})
	syncWhatsAppGhost(t, runtime, meiJID, "", types.ContactInfo{PushName: "Mei Ling"})
	if want := []string{"Aisha R.|+1 555-010-0002|~Mei", "Aisha R.|+1 555-010-0002 ~Ben|~Mei",
		"Aisha R.|+1 555-010-0002 ~Ben|~Mei Ling"}; !slices.Equal(hinted, want) {
		t.Fatalf("titles read at each hint = %v, want %v", hinted, want)
	}
	renamed := []string{localmatrix.ChatKey("whatsapp", "account", aisha), localmatrix.ChatKey("whatsapp", "account", number),
		localmatrix.ChatKey("whatsapp", "account", mei)}
	slices.Sort(renamed)
	if changed := takeChangedChats(t, runtime); !slices.Equal(changed, renamed) {
		t.Fatalf("changed chats = %v, want %v", changed, renamed)
	}
}
