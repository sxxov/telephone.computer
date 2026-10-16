package mobile

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"telephone.computer/connector-runtime/localmatrix"
)

// The reads the final UI shows beyond the lists (M13), through the native
// bridge: what kind a chat is and who spoke last, its people and mute, the
// muted count, messages by id, and an account's own names.

func roomOf(t *testing.T, runtime *Runtime, portal string) string {
	t.Helper()
	var roomID string
	if err := runtime.db.QueryRow(`SELECT room_id FROM local_chat WHERE portal_id=?`, portal).Scan(&roomID); err != nil {
		t.Fatal(err)
	}
	return roomID
}

func TestListChatsAnswersKindLastSenderMembersAndMute(t *testing.T) {
	runtime := openReadModelRuntime(t, "instagram")
	ctx := context.Background()
	for _, ghost := range []struct{ id, name string }{{"peer", "Wei Jie"}, {"other", "Mei Lin"}} {
		if err := runtime.bridge.DB.Ghost.Insert(ctx, &database.Ghost{BridgeID: runtime.bridge.ID, ID: networkid.UserID(ghost.id), Name: ghost.name,
			Identifiers: []string{}, Metadata: runtime.bridge.Network.GetDBMetaTypes().Ghost()}); err != nil {
			t.Fatal(err)
		}
	}
	for portal, roomType := range map[string]database.RoomType{"team": database.RoomTypeDefault, "pair": database.RoomTypeDM} {
		if err := runtime.bridge.DB.Portal.Insert(ctx, &database.Portal{BridgeID: runtime.bridge.ID,
			PortalKey: networkid.PortalKey{ID: networkid.PortalID(portal), Receiver: "account"}, Name: portal, RoomType: roomType,
			Metadata: runtime.bridge.Network.GetDBMetaTypes().Portal()}); err != nil {
			t.Fatal(err)
		}
		saveReadModelMessage(t, runtime, portal, portal+"-1", "hello", 0)
	}
	team := roomOf(t, runtime, "team")
	mutedUntil := time.Now().Add(time.Hour).UTC().Format(time.RFC3339Nano)
	if _, err := runtime.db.Exec(`INSERT INTO local_room(room_id,name,topic,is_direct,mute_until) VALUES (?,?,?,0,?), (?,?,?,1,'')`,
		team, "team", "", mutedUntil, roomOf(t, runtime, "pair"), "pair", ""); err != nil {
		t.Fatal(err)
	}
	for user, membership := range map[string]string{string(localmatrix.BotUserID): "join", string(localmatrix.OwnerID): "join", "@ghost_peer:" + localmatrix.ServerName: "join"} {
		if _, err := runtime.db.Exec(`INSERT INTO local_room_member(room_id,user_id,membership) VALUES (?,?,?)`, team, user, membership); err != nil {
			t.Fatal(err)
		}
	}

	page := callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 10}))
	byID := map[string]chatSummary{}
	for _, chat := range page.Chats {
		byID[chat.ConversationID] = chat
	}
	group, direct := byID["team"], byID["pair"]
	if group.Kind != "group" || group.LastSender == nil || *group.LastSender != "Wei Jie" || group.MemberCount == nil || *group.MemberCount != 2 || !group.Muted {
		t.Fatalf("group summary: %+v", group)
	}
	if direct.Kind != "direct" || direct.LastSender != nil || direct.MemberCount != nil || direct.Muted {
		t.Fatalf("direct summary: %+v", direct)
	}
	count := callNative[countMutedChatsResponse](t, runtime, "countMutedChats", nativeRequest(t, runtime, nil))
	if count.Muted != 1 {
		t.Fatalf("muted chats = %d, want 1", count.Muted)
	}
}

func TestReadMessagesLooksMessagesUpByID(t *testing.T) {
	runtime := openReadModelRuntime(t, "facebook_messenger")
	saveReadModelMessage(t, runtime, "thread-a", "a1", "first", 0)
	saveReadModelMessage(t, runtime, "thread-a", "a2", "second", 1)
	saveReadModelMessage(t, runtime, "thread-b", "b1", "elsewhere", 2)
	chatKey := localmatrix.ChatKey("facebook_messenger", "account", "thread-a")
	found := callNative[readMessagesResponse](t, runtime, "readMessages",
		nativeRequest(t, runtime, map[string]any{"chatKey": chatKey, "messageIds": []string{"a1", "b1", "nope", "a2"}}))
	if len(found.Events) != 2 || found.Events[0].MessageID != "a2" || found.Events[0].Text != "second" || found.Events[1].MessageID != "a1" {
		t.Fatalf("messages: %+v", found)
	}
	unknown := callNative[readMessagesResponse](t, runtime, "readMessages",
		nativeRequest(t, runtime, map[string]any{"chatKey": strings.Repeat("0", 64), "messageIds": []string{"a1"}}))
	if len(unknown.Events) != 0 {
		t.Fatalf("an unknown chat answered %+v", unknown)
	}
	tooMany := make([]string, 101)
	for index := range tooMany {
		tooMany[index] = "m"
	}
	for name, fields := range map[string]map[string]any{
		"no ids":       {"chatKey": chatKey, "messageIds": []string{}},
		"too many ids": {"chatKey": chatKey, "messageIds": tooMany},
		"no chat key":  {"messageIds": []string{"a1"}},
		"empty id":     {"chatKey": chatKey, "messageIds": []string{""}},
	} {
		if _, err := runtime.Call("readMessages", nativeRequest(t, runtime, fields)); !errors.Is(err, errNativeRequest) {
			t.Errorf("%s: error %v, want a refused request", name, err)
		}
	}
}

func TestReadAccountProfileNamesAccountsThroughTheBridge(t *testing.T) {
	runtime := openReadModelRuntime(t, "instagram")
	ctx := context.Background()
	if _, err := runtime.bridge.GetUserByMXID(ctx, localmatrix.OwnerID); err != nil {
		t.Fatal(err)
	}
	if err := runtime.bridge.DB.UserLogin.Insert(ctx, &database.UserLogin{BridgeID: runtime.bridge.ID, UserMXID: localmatrix.OwnerID,
		ID: "1784", RemoteName: "Aisha Rahman", RemoteProfile: status.RemoteProfile{Name: "Aisha Rahman"},
		Metadata: runtime.bridge.Network.GetDBMetaTypes().UserLogin()}); err != nil {
		t.Fatal(err)
	}
	if err := runtime.bridge.DB.Ghost.Insert(ctx, &database.Ghost{BridgeID: runtime.bridge.ID, ID: "1784", Name: "Aisha Rahman",
		Identifiers: []string{"instagram:aisha.rahman"}, Metadata: runtime.bridge.Network.GetDBMetaTypes().Ghost()}); err != nil {
		t.Fatal(err)
	}
	profile := callNative[readAccountProfileResponse](t, runtime, "readAccountProfile", nativeRequest(t, runtime, map[string]any{"accountId": "1784"}))
	if profile.Handle == nil || *profile.Handle != "aisha.rahman" || profile.Name == nil || *profile.Name != "Aisha Rahman" || profile.Phone != nil {
		t.Fatalf("instagram account: %+v", profile)
	}
	missing := callNative[readAccountProfileResponse](t, runtime, "readAccountProfile", nativeRequest(t, runtime, map[string]any{"accountId": "9999"}))
	if missing.Handle != nil || missing.Name != nil || missing.Phone != nil {
		t.Fatalf("an unknown account answered %+v", missing)
	}
	if _, err := runtime.Call("readAccountProfile", nativeRequest(t, runtime, nil)); !errors.Is(err, errNativeRequest) {
		t.Fatalf("a request without an account returned %v", err)
	}
}
