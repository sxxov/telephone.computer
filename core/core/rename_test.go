package core

import (
	"testing"
	"testing/synctest"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/networks/whatsapp/config"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// Under the product's config, a DM takes its person's name and follows a rename (private_chat_portal_meta): when the
// connector renames the person, as WhatsApp's connector does once the user saves them as a contact, the DM's row
// takes the new name, with no event in the chat itself.
func TestARenamedPersonRenamesTheirDM(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &historian{} }}
		c := New(nil, nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			synctest.Wait() // bridgev2's loops start in goroutines of their own; once each waits, Close can end them
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		br := c.bridge.Load()
		ctx := t.Context()
		user, err := br.GetUserByMXID(ctx, bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		login, err := user.NewLogin(ctx, &database.UserLogin{ID: "login"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		person := networkid.UserID("15550000002")
		ghost, err := br.GetGhostByID(ctx, person)
		if err != nil {
			t.Fatal(err)
		}
		ghost.UpdateInfo(ctx, &bridgev2.UserInfo{Name: new("+15550000002 ~Ais")})
		login.QueueRemoteEvent(&simplevent.ChatResync{
			EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, CreatePortal: true,
				PortalKey: networkid.PortalKey{ID: "dm", Receiver: login.ID}},
			ChatInfo: &bridgev2.ChatInfo{Type: new(database.RoomTypeDM), Members: &bridgev2.ChatMemberList{
				IsFull: true, OtherUserID: person, MemberMap: bridgev2.ChatMemberMap{
					person: {EventSender: bridgev2.EventSender{Sender: person}},
					"me":   {EventSender: bridgev2.EventSender{IsFromMe: true}},
				}}},
		})
		synctest.Wait()
		title := func() string {
			var chat coredb.Chat
			if err := c.store.Load().Read(ctx, func(q *coredb.Queries) (err error) {
				chat, err = q.LoadChat(ctx, canon.FormatChatKey("testnet", "login", "dm"))
				return err
			}); err != nil {
				t.Fatal(err)
			}
			return chat.Title
		}
		if got := title(); got != "+15550000002 ~Ais" {
			t.Fatalf("the DM is named %q; want its person's name, %q", got, "+15550000002 ~Ais")
		}
		ghost.UpdateInfo(ctx, &bridgev2.UserInfo{Name: new("Aisyah Rahman")})
		synctest.Wait()
		if got := title(); got != "Aisyah Rahman" {
			t.Errorf("once its person is renamed, the DM is named %q; want %q", got, "Aisyah Rahman")
		}
	})
}
