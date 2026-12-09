package chats_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"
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

// historian is an account's client whose chats have no history: it records the direction of each fetch bridgev2 makes.
// It implements the calls a chat's creation and backfill make; any other reaches the nil NetworkAPI it embeds, and
// panics. A historian that keeps history holds older history only the network has: the backfill queue's fetch finds
// that more needs a slow fetch, and one that may be slow, as a chat's own backfill makes, is a request to the network
// that is never answered, or fails at once when the historian is offline.
type historian struct {
	bridgev2.NetworkAPI
	keeps   bool
	offline bool
	mu      sync.Mutex
	fetches []bool // forward or not
	slow    int    // fetches that may ask the network
}

var _ bridgev2.BackfillingNetworkAPI = (*historian)(nil)

func (h *historian) Connect(context.Context) {}

func (h *historian) Disconnect() {}

func (h *historian) IsLoggedIn() bool { return true }

func (h *historian) IsThisUser(context.Context, networkid.UserID) bool { return false }

func (h *historian) GetChatInfo(context.Context, *bridgev2.Portal) (*bridgev2.ChatInfo, error) {
	return &bridgev2.ChatInfo{CanBackfill: true}, nil
}

func (h *historian) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	return &event.RoomFeatures{}
}

func (h *historian) FetchMessages(_ context.Context, params bridgev2.FetchMessagesParams) (
	*bridgev2.FetchMessagesResponse, error,
) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.fetches = append(h.fetches, params.Forward)
	switch {
	case params.AllowSlowFetch:
		h.slow++
		if h.offline {
			return nil, errOffline
		}
		if h.keeps {
			return &bridgev2.FetchMessagesResponse{HasMore: true, Pending: true}, nil
		}
	case h.keeps && !params.Forward:
		return &bridgev2.FetchMessagesResponse{HasMore: true, MoreRequiresSlowFetch: true}, nil
	}
	return &bridgev2.FetchMessagesResponse{Forward: params.Forward}, nil
}

// errOffline is an offline historian's answer to a fetch that would ask the network.
var errOffline = errors.New("not connected")

func (h *historian) countSlowFetches() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.slow
}

func (h *historian) countOlderFetches() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, forward := range h.fetches {
		if !forward {
			n++
		}
	}
	return n
}

// Once the core has started, bridgev2's backfill queue runs under the product's config: a chat that can backfill, once
// made, has its older history fetched within the queue's first batches, with no lifecycle call. bridgev2 starts the
// queue only from StartLogins, which the core never calls.
func TestTheBackfillQueueFetchesAChatsOlderHistoryOnceTheCoreStarts(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		client := &historian{}
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client }}
		c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			synctest.Wait() // bridgev2's loops start in goroutines of their own; once each waits, Close can end them
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		openChat(t, testnet)
		time.Sleep(5 * time.Minute)
		if n := client.countOlderFetches(); n != 1 {
			t.Errorf("the chat's older history was fetched %d times in its first five minutes; want once", n)
		}
	})
}

// A chat's full sync is the chat's own state in core.sqlite, so it outlives the core: SetHistorySync asks the network
// for the chat's older history, and a core started again over the same files asks again, with no command, while the
// chat is short of its start. The network never answers, so each core asks once within the backfill queue's turn.
func TestAFullSyncResumesWhenTheCoreStartsAgain(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		dir := t.TempDir()
		client := &historian{keeps: true}
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client }}
		turn := config.QueueBatchDelay*time.Second + bridgev2.BackfillQueueMaxEmptyBackoff
		for i, command := range []bool{true, false} {
			c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
			if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
				t.Fatal(err)
			}
			if command {
				openChat(t, testnet)
				time.Sleep(turn)
				if _, err := c.Services.Chat.SetHistorySync(t.Context(), &corev1.SetHistorySyncRequest{
					ChatKey: canon.FormatChatKey("testnet", "account", "chat"), Sync: corev1.HistorySync_HISTORY_SYNC_FULL,
				}); err != nil {
					t.Fatal(err)
				}
			}
			time.Sleep(turn)
			if n := client.countSlowFetches(); n != i+1 {
				t.Errorf("core %d: the network was asked for the chat's older history %d times; want %d", i, n, i+1)
			}
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}
	})
}

// openChat links the account "account" in the bridge testnet was given and has the network make its chat "chat", which
// can backfill, as a network makes a chat the user has on it.
func openChat(t *testing.T, testnet *network.Connector) {
	br := testnet.FindBridge()
	user, err := br.GetUserByMXID(t.Context(), bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	account, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "account"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	account.QueueRemoteEvent(&simplevent.ChatResync{
		EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, CreatePortal: true,
			PortalKey: networkid.PortalKey{ID: "chat", Receiver: account.ID}},
		ChatInfo: &bridgev2.ChatInfo{CanBackfill: true},
	})
}

// A chat whose network gives it no batch of history still shows an exact total once its backfill has found its
// start: its row refreshes as its conversation opens.
func TestAChatWithNoHistoryShowsAnExactTotalAsItsConversationOpens(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &historian{} }}
		c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		openChat(t, testnet)
		time.Sleep(5 * time.Minute) // the backfill queue's first batches, which find the chat's start
		ctx, cancel := context.WithCancel(t.Context())
		var mu sync.Mutex
		var drawn []*corev1.ChatHistory
		go func() {
			request := &corev1.ObserveChatRequest{ChatKey: canon.FormatChatKey("testnet", "account", "chat")}
			_ = c.Services.Chat.ObserveChat(ctx, request,
				func(update *corev1.ObserveChatResponse) error {
					mu.Lock()
					defer mu.Unlock()
					for _, row := range update.GetRows() {
						drawn = append(drawn, row.GetHistory())
					}
					return nil
				})
		}()
		time.Sleep(time.Second)
		synctest.Wait()
		mu.Lock()
		want := &corev1.ChatHistory{Sync: corev1.HistorySync_HISTORY_SYNC_DEFAULT}
		if len(drawn) == 0 || !proto.Equal(drawn[len(drawn)-1], want) {
			t.Errorf("the conversation drew %v; want %v at last", drawn, want)
		}
		mu.Unlock()
		cancel()
		synctest.Wait()
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
}

// While each backfill of a chat in full sync fails, as while its account is offline, the full sync waits a minute
// after the first failure and twice as long after each next one: six asks in its first hour, at 0, 1, 3, 7, 15 and
// 31 minutes.
func TestAFullSyncBacksOffWhileItsBackfillsFail(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		client := &historian{keeps: true, offline: true}
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client }}
		c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		openChat(t, testnet)
		time.Sleep(5 * time.Minute)
		if _, err := c.Services.Chat.SetHistorySync(t.Context(), &corev1.SetHistorySyncRequest{
			ChatKey: canon.FormatChatKey("testnet", "account", "chat"), Sync: corev1.HistorySync_HISTORY_SYNC_FULL,
		}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Hour - time.Second)
		if n := client.countSlowFetches(); n != 6 {
			t.Errorf("the network was asked %d times in the full sync's first hour; want 6", n)
		}
		synctest.Wait()
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
}

// Under the product's config, a DM takes its person's name and follows a rename (private_chat_portal_meta): when the
// connector renames the person, as WhatsApp's connector does once the user saves them as a contact, the DM's row
// takes the new name, with no event in the chat itself.
func TestARenamedPersonRenamesTheirDM(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &historian{} }}
		c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge()})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			synctest.Wait() // bridgev2's loops start in goroutines of their own; once each waits, Close can end them
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		br := testnet.FindBridge()
		ctx := t.Context()
		user, err := br.GetUserByMXID(ctx, bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		account, err := user.NewLogin(ctx, &database.UserLogin{ID: "account"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		person := networkid.UserID("15550000002")
		ghost, err := br.GetGhostByID(ctx, person)
		if err != nil {
			t.Fatal(err)
		}
		ghost.UpdateInfo(ctx, &bridgev2.UserInfo{Name: new("+15550000002 ~Ais")})
		account.QueueRemoteEvent(&simplevent.ChatResync{
			EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, CreatePortal: true,
				PortalKey: networkid.PortalKey{ID: "dm", Receiver: account.ID}},
			ChatInfo: &bridgev2.ChatInfo{Type: new(database.RoomTypeDM), Members: &bridgev2.ChatMemberList{
				IsFull: true, OtherUserID: person, MemberMap: bridgev2.ChatMemberMap{
					person: {EventSender: bridgev2.EventSender{Sender: person}},
					"me":   {EventSender: bridgev2.EventSender{IsFromMe: true}},
				}}},
		})
		synctest.Wait()
		title := func() string { return readTitle(t, c, canon.FormatChatKey("testnet", "account", "dm")) }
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

// errRead ends the inbox's stream once its first snapshot is read.
var errRead = errors.New("read")

// readTitle reads the chat's title as the inbox draws it: from the stream's first snapshot.
func readTitle(t *testing.T, c *core.Core, chat string) string {
	title := ""
	err := c.Services.Inbox.ObserveInbox(context.Background(), &corev1.ObserveInboxRequest{Limit: app.InboxWindow},
		func(update *corev1.ObserveInboxResponse) error {
			if !update.GetSnapshot() {
				return nil
			}
			for _, row := range update.GetRows() {
				if row.GetKey() == chat {
					title = row.GetTitle()
				}
			}
			return errRead
		})
	if !errors.Is(err, errRead) {
		t.Fatalf("ObserveInbox = %v; want its snapshot", err)
	}
	return title
}

// A group two of the user's accounts are in is a chat per account, as the network's own app on two phones shows it:
// the list holds it twice, once under each account, each chat holds only what its account received, and a send from
// each goes through its own account.
func TestAGroupTwoAccountsShareIsAChatPerAccount(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		clients := map[networkid.UserLoginID]*sendingClient{"first": {}, "second": {}}
		testnet := &network.Connector{ID: "testnet", Groups: []networkid.PortalID{"group"},
			Client: func(ul *bridgev2.UserLogin) bridgev2.NetworkAPI { return clients[ul.ID] }}
		c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: config.BuildBridge(),
			IsShared: testnet.IsShared})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			synctest.Wait() // bridgev2's loops start in goroutines of their own; once each waits, Close can end them
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})
		user, err := testnet.FindBridge().GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		// Each account receives its own messages in the group: the first one, the second two.
		received := map[networkid.UserLoginID]int{"first": 1, "second": 2}
		for _, login := range []networkid.UserLoginID{"first", "second"} {
			account, err := user.NewLogin(t.Context(), &database.UserLogin{ID: login}, nil)
			if err != nil {
				t.Fatal(err)
			}
			for i := range received[login] {
				res := account.QueueRemoteEvent(&simplevent.PreConvertedMessage{
					EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventMessage, CreatePortal: true,
						PortalKey: networkid.PortalKey{ID: "group", Receiver: login},
						Sender:    bridgev2.EventSender{Sender: "alice"}, Timestamp: time.Now()},
					ID: networkid.MessageID(fmt.Sprintf("%s-%d", login, i)),
					Data: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage,
						Content: &event.MessageEventContent{MsgType: event.MsgText, Body: sink.Sentinel}}}}})
				if !res.Success {
					t.Fatalf("%s's message %d was not handled: %v", login, i, res.Error)
				}
			}
		}
		synctest.Wait()
		listed := map[string]string{}
		for _, row := range app.ReadInbox(t, c.Services.Inbox) {
			listed[row.GetKey()] = row.GetAccountKey()
		}
		if len(listed) != 2 {
			t.Errorf("the list holds %d chats; want the group twice, once per account", len(listed))
		}
		for login, n := range received {
			chat := canon.FormatChatKey("testnet", string(login), "group")
			if account, want := listed[chat], canon.FormatAccountKey("testnet", string(login)); account != want {
				t.Errorf("%s's chat of the group is listed %t, under its own account %t; want both", login,
					account != "", account == want)
			}
			if rows := app.ReadTimeline(t, c.Services.Chat, chat); len(rows) != n {
				t.Errorf("%s's chat of the group holds %d messages; want the %d its account received", login,
					len(rows), n)
			}
			if _, err := c.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: chat,
				Text: sink.Sentinel}); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
		}
		for login, client := range clients {
			want := []networkid.PortalKey{{ID: "group", Receiver: login}}
			if got := client.listSentTo(); !slices.Equal(got, want) {
				t.Errorf("%s's account sent to %v; want its own chat of the group alone, %v", login, got, want)
			}
		}
	})
}

// sendingClient is an account that takes every message the user sends, and records the portal of each. It implements
// the calls a chat's creation and a send make; any other reaches the nil NetworkAPI it embeds, and panics.
type sendingClient struct {
	bridgev2.NetworkAPI
	mu     sync.Mutex
	sentTo []networkid.PortalKey
}

func (s *sendingClient) Connect(context.Context)                           {}
func (s *sendingClient) Disconnect()                                       {}
func (s *sendingClient) IsLoggedIn() bool                                  { return true }
func (s *sendingClient) LogoutRemote(context.Context)                      {}
func (s *sendingClient) IsThisUser(context.Context, networkid.UserID) bool { return false }

func (s *sendingClient) GetUserInfo(context.Context, *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	return nil, nil
}

func (s *sendingClient) GetChatInfo(context.Context, *bridgev2.Portal) (*bridgev2.ChatInfo, error) {
	return &bridgev2.ChatInfo{Type: new(database.RoomTypeDefault)}, nil
}

func (s *sendingClient) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	return &event.RoomFeatures{MaxTextLength: 65536}
}

func (s *sendingClient) HandleMatrixMessage(_ context.Context, msg *bridgev2.MatrixMessage) (
	*bridgev2.MatrixMessageResponse, error,
) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sentTo = append(s.sentTo, msg.Portal.PortalKey)
	return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: networkid.MessageID(fmt.Sprintf("sent-%d",
		len(s.sentTo))), Timestamp: time.Now()}}, nil
}

func (s *sendingClient) listSentTo() []networkid.PortalKey {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.sentTo)
}
