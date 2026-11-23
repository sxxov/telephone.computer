package core

import (
	"context"
	"errors"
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

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/bridge/bridgetest"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/shared/chatkey"
)

// historian is a login's client whose chats have no history: it records the direction of each fetch bridgev2 makes.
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

// asked counts the fetches that may ask the network.
func (h *historian) asked() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.slow
}

// backwards counts the fetches of older history.
func (h *historian) backwards() int {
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

// Once the core has started, bridgev2's backfill queue runs under the product's config: a chat that can backfill,
// once made, has its older history fetched within the queue's first batches, with no lifecycle call. bridgev2
// starts the queue only from StartLogins, which the core never calls.
func TestTheBackfillQueueFetchesAChatsOlderHistoryOnceTheCoreStarts(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		client := &historian{}
		network := &bridgetest.Network{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client }}
		c := New(nil, nil, &Network{Connector: network, Config: config.Bridge()})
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
		user, err := br.GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		login, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "login"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		login.QueueRemoteEvent(&simplevent.ChatResync{
			EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, CreatePortal: true,
				PortalKey: networkid.PortalKey{ID: "chat", Receiver: login.ID}},
			ChatInfo: &bridgev2.ChatInfo{CanBackfill: true},
		})
		time.Sleep(5 * time.Minute)
		if n := client.backwards(); n != 1 {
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
		network := &bridgetest.Network{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client }}
		turn := config.QueueBatchDelay*time.Second + bridgev2.BackfillQueueMaxEmptyBackoff
		for i, command := range []bool{true, false} {
			c := New(nil, nil, &Network{Connector: network, Config: config.Bridge()})
			if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: dir}); err != nil {
				t.Fatal(err)
			}
			if command {
				br := c.bridge.Load()
				user, err := br.GetUserByMXID(t.Context(), bridge.UserID)
				if err != nil {
					t.Fatal(err)
				}
				login, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "login"}, nil)
				if err != nil {
					t.Fatal(err)
				}
				login.QueueRemoteEvent(&simplevent.ChatResync{
					EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, CreatePortal: true,
						PortalKey: networkid.PortalKey{ID: "chat", Receiver: login.ID}},
					ChatInfo: &bridgev2.ChatInfo{CanBackfill: true},
				})
				time.Sleep(turn)
				if _, err := c.SetHistorySync(t.Context(), &corev1.SetHistorySyncRequest{
					ChatKey: chatkey.Of("testnet", "login", "chat"), Sync: corev1.HistorySync_HISTORY_SYNC_FULL,
				}); err != nil {
					t.Fatal(err)
				}
			}
			time.Sleep(turn)
			if n := client.asked(); n != i+1 {
				t.Errorf("core %d: the network was asked for the chat's older history %d times; want %d", i, n, i+1)
			}
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}
	})
}

// openChat makes the login "login" in c's bridge and has the network make its chat "chat", which can backfill.
func openChat(t *testing.T, c *Core) {
	br := c.bridge.Load()
	user, err := br.GetUserByMXID(t.Context(), bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "login"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	login.QueueRemoteEvent(&simplevent.ChatResync{
		EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, CreatePortal: true,
			PortalKey: networkid.PortalKey{ID: "chat", Receiver: login.ID}},
		ChatInfo: &bridgev2.ChatInfo{CanBackfill: true},
	})
}

// A chat whose network gives it no batch of history still shows an exact total once its backfill has found its
// start: its row refreshes as its conversation opens.
func TestAChatWithNoHistoryShowsAnExactTotalAsItsConversationOpens(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		c := New(nil, nil, &Network{Connector: &bridgetest.Network{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &historian{} }}, Config: config.Bridge()})
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		openChat(t, c)
		time.Sleep(5 * time.Minute) // the backfill queue's first batches, which find the chat's start
		ctx, cancel := context.WithCancel(t.Context())
		var mu sync.Mutex
		var drawn []*corev1.ChatHistory
		go func() {
			_ = c.ObserveChat(ctx, &corev1.ObserveChatRequest{ChatKey: chatkey.Of("testnet", "login", "chat")},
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

// While each backfill of a chat in full sync fails, as while its login is offline, the full sync waits a minute
// after the first failure and twice as long after each next one: six asks in its first hour, at 0, 1, 3, 7, 15 and
// 31 minutes.
func TestAFullSyncBacksOffWhileItsBackfillsFail(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		client := &historian{keeps: true, offline: true}
		c := New(nil, nil, &Network{Connector: &bridgetest.Network{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return client }}, Config: config.Bridge()})
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		openChat(t, c)
		time.Sleep(5 * time.Minute)
		if _, err := c.SetHistorySync(t.Context(), &corev1.SetHistorySyncRequest{
			ChatKey: chatkey.Of("testnet", "login", "chat"), Sync: corev1.HistorySync_HISTORY_SYNC_FULL,
		}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Hour - time.Second)
		if n := client.asked(); n != 6 {
			t.Errorf("the network was asked %d times in the full sync's first hour; want 6", n)
		}
		synctest.Wait()
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
}
