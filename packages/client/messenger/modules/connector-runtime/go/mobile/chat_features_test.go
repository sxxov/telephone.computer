package mobile

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/mautrix-meta/pkg/messagix/table"
	"go.mau.fi/mautrix-meta/pkg/metaid"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

// Chat features and group actions (M14), through the bridge's own handling of
// WhatsApp's group events against fakeWhatsApp (whatsapp_server_test.go): the
// connector turns a group's info into the portal and room the features read.

// chatFixture is one connected WhatsApp account with the chats the bridge made
// from the source's events.
type chatFixture struct {
	server  *fakeWhatsApp
	runtime *Runtime
	client  *wa.WhatsAppClient
	account string
	self    types.JID
}

func newChatFixture(t *testing.T, accountID string) *chatFixture {
	t.Helper()
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	client := connectFakeWhatsApp(t, server, runtime, accountID)
	// A test reads what an action put on the wire from the retry store.
	client.Client.UseRetryMessageStore = true
	return &chatFixture{server: server, runtime: runtime, client: client, account: accountID,
		self: types.NewJID(accountID+"99", types.HiddenUserServer)}
}

func (fixture *chatFixture) chat(conversation string) chatRef {
	return chatRef{Network: "whatsapp", AccountID: fixture.account, ConversationID: conversation}
}

// waitFor polls the local database until the query's single count is positive.
func (fixture *chatFixture) waitFor(t *testing.T, what, query string, args ...any) {
	t.Helper()
	eventually(t, what, func() (bool, bool) {
		var count int
		if err := fixture.runtime.db.QueryRow(query, args...).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return true, count > 0
	})
}

// joinGroup has the source tell the account about a group, with the account
// as an admin, or not, and the settings the group has.
type groupSettings struct {
	topic             string
	timerSeconds      uint32
	announce, locked  bool
	selfAdmin         bool
	creator, memberID string
}

func (fixture *chatFixture) joinGroup(t *testing.T, number string, settings groupSettings) types.JID {
	t.Helper()
	group := types.NewJID(number, types.GroupServer)
	creator := types.NewJID("20"+number[len(number)-8:], types.HiddenUserServer)
	member := types.NewJID("21"+number[len(number)-8:], types.HiddenUserServer)
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.JoinedGroup{GroupInfo: types.GroupInfo{
		JID: group, GroupName: types.GroupName{Name: "Tan family"}, GroupTopic: types.GroupTopic{Topic: settings.topic},
		GroupAnnounce: types.GroupAnnounce{IsAnnounce: settings.announce}, GroupLocked: types.GroupLocked{IsLocked: settings.locked},
		GroupEphemeral: types.GroupEphemeral{IsEphemeral: settings.timerSeconds > 0, DisappearingTimer: settings.timerSeconds},
		Participants: []types.GroupParticipant{
			{JID: fixture.self, LID: fixture.self, IsAdmin: settings.selfAdmin},
			{JID: creator, LID: creator, IsAdmin: true, IsSuperAdmin: true},
			{JID: member, LID: member},
		},
	}})
	fixture.waitFor(t, "the group's room state", `SELECT count(*) FROM local_room_state AS s JOIN portal AS p ON p.mxid = s.room_id
		WHERE p.id = ? AND s.event_type = 'm.room.power_levels'`, group.String())
	return group
}

// hearFromPeer has a direct chat's person say hello, so the bridge makes the chat.
func (fixture *chatFixture) hearFromPeer(t *testing.T, number string) types.JID {
	t.Helper()
	peer := types.NewJID(number, types.HiddenUserServer)
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: peer, Sender: peer},
			ID: types.MessageID("3EB0HELLO" + number), Timestamp: time.Now().Truncate(time.Second)},
		Message: &waE2E.Message{Conversation: proto.String("hello")},
	})
	fixture.waitFor(t, "the direct chat", `SELECT count(*) FROM local_event WHERE portal_id = ?`, peer.String())
	fixture.waitFor(t, "the direct chat's portal", `SELECT count(*) FROM portal WHERE id = ? AND room_type = 'dm'`, peer.String())
	return peer
}

func (fixture *chatFixture) features(t *testing.T, conversation string) readChatFeaturesResponse {
	t.Helper()
	return callSend[readChatFeaturesResponse](t, fixture.runtime, "readChatFeatures",
		sendRequest(fixture.runtime, fixture.chat(conversation), nil))
}

func TestWhatsAppGroupFeaturesFollowWhatTheBridgeSavedOfTheGroup(t *testing.T) {
	fixture := newChatFixture(t, "60123456901")
	club := fixture.joinGroup(t, "120363412345678901", groupSettings{topic: "Sunday lunch plans", timerSeconds: 7 * 24 * 3600,
		announce: true, locked: true, selfAdmin: true})
	guests := fixture.joinGroup(t, "120363412345678902", groupSettings{selfAdmin: false})

	admin := fixture.features(t, club.String())
	if admin.Description == nil || *admin.Description != "Sunday lunch plans" {
		t.Fatalf("description = %v", admin.Description)
	}
	if admin.Disappearing == nil || admin.Disappearing.TimerMs != 7*24*3600*1000 || len(admin.Disappearing.Options) != 3 ||
		admin.Disappearing.Options[0] != 24*3600*1000 || admin.Disappearing.Options[2] != 90*24*3600*1000 {
		t.Fatalf("disappearing = %+v", admin.Disappearing)
	}
	if admin.Encryption == nil || *admin.Encryption != "end_to_end" {
		t.Fatalf("encryption = %v", admin.Encryption)
	}
	if admin.Permissions == nil || *admin.Permissions != (chatPermissions{Role: "admin", EditInfo: "admins", Send: "admins"}) {
		t.Fatalf("permissions = %+v", admin.Permissions)
	}
	if !admin.Invite || !admin.Leave || admin.Report {
		t.Fatalf("invite=%v leave=%v report=%v", admin.Invite, admin.Leave, admin.Report)
	}
	if admin.Reactions == nil || len(admin.Reactions.Allowed) != 0 || !admin.MessageInfo {
		t.Fatalf("reactions=%+v messageInfo=%v", admin.Reactions, admin.MessageInfo)
	}
	// No key to write app state has reached this account, so delete for me and star are not offered.
	if admin.DeleteForMe || admin.Star {
		t.Fatalf("deleteForMe=%v star=%v without an app state key", admin.DeleteForMe, admin.Star)
	}

	guest := fixture.features(t, guests.String())
	if guest.Description != nil || guest.Invite || !guest.Leave ||
		guest.Disappearing == nil || guest.Disappearing.TimerMs != 0 ||
		guest.Permissions == nil || *guest.Permissions != (chatPermissions{Role: "member", EditInfo: "members", Send: "members"}) {
		t.Fatalf("a member's features = %+v", guest)
	}

	peer := fixture.hearFromPeer(t, "2055550101")
	direct := fixture.features(t, peer.String())
	if direct.Description != nil || direct.Permissions != nil || direct.Invite || direct.Leave ||
		direct.Disappearing == nil || direct.Reactions == nil || direct.Encryption == nil {
		t.Fatalf("a direct chat's features = %+v", direct)
	}

	nobody := fixture.features(t, "120363412345678999@g.us")
	if nobody.Description != nil || nobody.Reactions != nil || nobody.Leave || nobody.Invite || nobody.MessageInfo {
		t.Fatalf("a chat the phone does not hold has features %+v", nobody)
	}
}

// groupQueries is the group queries the source has seen, as "type child".
func groupQueries(server *fakeWhatsApp) []string {
	var seen []string
	for _, query := range server.queriesIn("w:g2") {
		child := ""
		if children := query.GetChildren(); len(children) > 0 {
			child = children[0].Tag
		}
		seen = append(seen, query.Attrs["type"].(string)+" "+child)
	}
	return seen
}

func TestInviteLinkComesFromTheSourceForAnAdminAndNeverForAMemberOrADirectChat(t *testing.T) {
	fixture := newChatFixture(t, "60123456902")
	club := fixture.joinGroup(t, "120363412345678911", groupSettings{topic: "Lunch", selfAdmin: true})
	guests := fixture.joinGroup(t, "120363412345678912", groupSettings{selfAdmin: false})
	peer := fixture.hearFromPeer(t, "2055550102")
	ask := func(conversation string) readInviteLinkResponse {
		return callSend[readInviteLinkResponse](t, fixture.runtime, "readInviteLink", sendRequest(fixture.runtime, fixture.chat(conversation), nil))
	}

	got := ask(club.String())
	if got.Outcome != "done" || got.Url == nil || *got.Url != "https://chat.whatsapp.com/FakeInviteCode123" {
		t.Fatalf("an admin's invite link = %+v", got)
	}
	if seen := groupQueries(fixture.server); len(seen) != 1 || seen[0] != "get invite" {
		t.Fatalf("the source saw %v, want one invite query", seen)
	}
	for name, conversation := range map[string]string{"a member": guests.String(), "a direct chat": peer.String()} {
		if refused := ask(conversation); refused.Outcome != "refused" || refused.Url != nil {
			t.Errorf("%s asked for a link: %+v", name, refused)
		}
	}
	if seen := groupQueries(fixture.server); len(seen) != 1 {
		t.Fatalf("a refused ask reached the source: %v", seen)
	}
	// The source says the account may not, though the saved state said admin.
	fixture.server.refuseGroupQuery("401")
	if denied := ask(club.String()); denied.Outcome != "refused" || denied.Url != nil {
		t.Fatalf("a link the source denied = %+v", denied)
	}
}

func TestLeaveGroupGoesToTheSourceUnderThePolicyAndTheGate(t *testing.T) {
	fixture := newChatFixture(t, "60123456903")
	club := fixture.joinGroup(t, "120363412345678921", groupSettings{topic: "Lunch", selfAdmin: false})
	peer := fixture.hearFromPeer(t, "2055550103")
	leave := func(conversation string) string {
		return callSend[leaveChatResponse](t, fixture.runtime, "leaveChat", sendRequest(fixture.runtime, fixture.chat(conversation), nil)).Outcome
	}

	if got := leave(peer.String()); got != "refused" {
		t.Fatalf("leaving a direct chat = %s", got)
	}
	if seen := groupQueries(fixture.server); len(seen) != 0 {
		t.Fatalf("a direct chat's leave reached the source: %v", seen)
	}
	// An account the platform policy holds back does nothing, and can tap again.
	fixture.runtime.policy.restrict(fixture.account, "checkpoint", time.Now().Add(time.Hour))
	if got := leave(club.String()); got != "unavailable" {
		t.Fatalf("leaving while the account is held back = %s", got)
	}
	if seen := groupQueries(fixture.server); len(seen) != 0 {
		t.Fatalf("a held-back account's leave reached the source: %v", seen)
	}
	fixture.runtime.policy.connected(fixture.account)

	if got := leave(club.String()); got != "done" {
		t.Fatalf("leaving a group = %s", got)
	}
	seen := fixture.server.queriesIn("w:g2")
	if len(seen) != 1 || seen[0].Attrs["type"] != "set" || seen[0].GetChildren()[0].Tag != "leave" {
		t.Fatalf("the source saw %v, want one leave", groupQueries(fixture.server))
	}
	group, _ := seen[0].GetChildren()[0].GetChildren()[0].Attrs["id"].(types.JID)
	if group != club {
		t.Fatalf("the leave named %v, want %v", group, club)
	}

	// Without a connection to the source nothing is sent.
	fixture.client.Client.Disconnect()
	if got := leave(club.String()); got != "unavailable" {
		t.Fatalf("leaving while the source is not connected = %s", got)
	}
	if len(fixture.server.queriesIn("w:g2")) != 1 {
		t.Fatal("a leave without a connection reached the source")
	}
}

// metaFeatures reads one Messenger or Instagram chat's features.
func metaFeatures(t *testing.T, sender *metaSender, conversation string) readChatFeaturesResponse {
	t.Helper()
	chat := chatRef{Network: sender.source.network, AccountID: metaSelf, ConversationID: conversation}
	return callSend[readChatFeaturesResponse](t, sender.runtime, "readChatFeatures", sendRequest(sender.runtime, chat, nil))
}

func TestMessengerAndInstagramReportOnlyReactionsAndNoGroupOptions(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		got := metaFeatures(t, sender, chat.ConversationID)
		if got.Reactions == nil || len(got.Reactions.Allowed) != 0 {
			t.Fatalf("reactions = %+v, want any emoji", got.Reactions)
		}
		// Neither connector reports a timer, receipts, a leave, or anything of delete for me and star.
		if got.Description != nil || got.Disappearing != nil || got.Encryption != nil || got.Permissions != nil ||
			got.Invite || got.Leave || got.Report || got.DeleteForMe || got.Star || got.MessageInfo {
			t.Fatalf("direct chat features = %+v", got)
		}
		// A group has no leave or invite link either: mautrix-meta can add and remove people, not link or leave.
		group := createMetaGroup(t, sender.runtime, "200000000002", "Weekend plans")
		if got := metaFeatures(t, sender, group); got.Leave || got.Invite || got.Permissions != nil || got.Description != nil || got.Reactions == nil {
			t.Fatalf("group features = %+v", got)
		}
	})
}

func TestMessengerSaysAChatIsEncryptedOnlyWhenTheSourceMakesItAnEncryptedThread(t *testing.T) {
	sender, chat := newMetaSender(t, metaSources[0])
	if got := metaFeatures(t, sender, chat.ConversationID); got.Encryption != nil {
		t.Fatalf("an ordinary Messenger chat is not said to be encrypted: %v", *got.Encryption)
	}
	portal, err := sender.runtime.bridge.DB.Portal.GetByKey(context.Background(), networkid.PortalKey{
		ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(metaSelf)})
	if err != nil || portal == nil {
		t.Fatalf("portal: %v, %v", portal, err)
	}
	portal.Metadata.(*metaid.PortalMetadata).ThreadType = table.ENCRYPTED_OVER_WA_ONE_TO_ONE
	if err := sender.runtime.bridge.DB.Portal.Update(context.Background(), portal); err != nil {
		t.Fatal(err)
	}
	if got := metaFeatures(t, sender, chat.ConversationID); got.Encryption == nil || *got.Encryption != "end_to_end" {
		t.Fatalf("an encrypted Messenger thread = %v", got.Encryption)
	}
}

// createMetaGroup makes a group chat of the linked account and returns its id.
func createMetaGroup(t *testing.T, runtime *Runtime, portalID, name string) string {
	t.Helper()
	ctx := context.Background()
	key := networkid.PortalKey{ID: networkid.PortalID(portalID), Receiver: networkid.UserLoginID(metaSelf)}
	roomID := runtime.bridge.Matrix.GenerateDeterministicRoomID(key)
	if _, err := runtime.bridge.Matrix.BotIntent().CreateRoom(ctx, &mautrix.ReqCreateRoom{BeeperLocalRoomID: roomID}); err != nil {
		t.Fatal(err)
	}
	meta := runtime.bridge.Network.GetDBMetaTypes().Portal().(*metaid.PortalMetadata)
	if err := runtime.bridge.DB.Portal.Insert(ctx, &database.Portal{BridgeID: runtime.bridge.ID, PortalKey: key, MXID: roomID,
		Name: name, Topic: "A topic the connector does not set", Metadata: meta}); err != nil {
		t.Fatal(err)
	}
	return portalID
}
