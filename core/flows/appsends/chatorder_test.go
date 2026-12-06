package appsends_test

import (
	"context"
	"fmt"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

// A text sent from this phone puts its chat at the top of the list and reads it, as WhatsApp does: the chat that was
// second, with two messages unread, is first with none the moment the send is a row of it, with no word from the
// network. The phone fake serves no message from another person, so the chats are a test network's.
func TestASendFromThisPhoneMovesItsChatToTheTopAndReadsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return takingClient{} }}
		c := core.New(nil, nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})
		user, err := testnet.FindBridge().GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		account, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "account"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		now := time.Now()
		arrive := func(chat, message string, ago time.Duration) {
			res := account.QueueRemoteEvent(&simplevent.PreConvertedMessage{
				EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventMessage, CreatePortal: true,
					PortalKey: networkid.PortalKey{ID: networkid.PortalID(chat), Receiver: account.ID},
					Sender:    bridgev2.EventSender{Sender: networkid.UserID(chat)}, Timestamp: now.Add(-ago)},
				ID: networkid.MessageID(message), Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{
					Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText,
						Body: sink.Sentinel}}}}})
			if !res.Success {
				t.Fatalf("the network's message %s was not handled: %v", message, res.Error)
			}
		}
		arrive("second", "s1", 3*time.Minute)
		arrive("second", "s2", 2*time.Minute)
		arrive("first", "f1", time.Minute)
		synctest.Wait()
		first, second := canon.FormatChatKey("testnet", "account", "first"), canon.FormatChatKey("testnet", "account",
			"second")
		before := app.ReadInbox(t, c.Services.Inbox)
		if len(before) != 2 || before[0].GetKey() != first || before[1].GetKey() != second || before[1].GetUnread() != 2 {
			t.Fatalf("before the send the list is %s, want the chat with one message first and the other, with 2 unread, second",
				describeInbox(before))
		}

		sent, err := c.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: second, Text: sink.Sentinel})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		synctest.Wait()
		after := app.ReadInbox(t, c.Services.Inbox)
		if len(after) != 2 || after[0].GetKey() != second || after[0].GetUnread() != 0 || after[1].GetKey() != first {
			t.Errorf("after the send the list is %s, want the chat sent to first, with 0 unread, above the other",
				describeInbox(after))
		}
	})
}

// takingClient is a network account that takes every message the user sends.
type takingClient struct{ bridgev2.NetworkAPI }

func (takingClient) Connect(context.Context)                           {}
func (takingClient) Disconnect()                                       {}
func (takingClient) IsLoggedIn() bool                                  { return true }
func (takingClient) LogoutRemote(context.Context)                      {}
func (takingClient) IsThisUser(context.Context, networkid.UserID) bool { return false }
func (takingClient) GetUserInfo(context.Context, *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	return nil, nil
}

func (takingClient) GetChatInfo(context.Context, *bridgev2.Portal) (*bridgev2.ChatInfo, error) {
	return &bridgev2.ChatInfo{}, nil
}

func (takingClient) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	return &event.RoomFeatures{MaxTextLength: 65536}
}

func (takingClient) HandleMatrixMessage(_ context.Context, msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse,
	error,
) {
	return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: "sent", Timestamp: time.Now()}}, nil
}

// describeInbox words the list as each row's place and unread count, never a title.
func describeInbox(rows []*corev1.InboxRow) string {
	var out string
	for i, row := range rows {
		out += fmt.Sprintf(" %d:unread %d", i+1, row.GetUnread())
	}
	return out
}
