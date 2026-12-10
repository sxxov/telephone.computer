package chats_test

import (
	"context"
	"errors"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/network"
	"telephone.computer/shared/canon"
)

func TestTheChatBarShowsWhoIsTypingUntilTheyStopOrTimeOut(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &network.Taker{} }}
		c := core.New(app.Host{}.Serve(), nil, &bridge.Network{Connector: testnet, Config: bridge.BuildConfig()})
		if _, err := c.Services.Lifecycle.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		defer func() {
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		br := testnet.FindBridge()
		user, err := br.GetUserByMXID(t.Context(), bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		account, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "account"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, name := range []string{"Alice", "Bob"} {
			ghost, err := br.GetGhostByID(t.Context(), networkid.UserID(name))
			if err != nil {
				t.Fatal(err)
			}
			ghost.UpdateInfo(t.Context(), &bridgev2.UserInfo{Name: &name})
		}
		portal := networkid.PortalKey{ID: "group", Receiver: account.ID}
		if res := account.QueueRemoteEvent(&simplevent.ChatResync{
			EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, CreatePortal: true, PortalKey: portal},
			ChatInfo:  &bridgev2.ChatInfo{},
		}); !res.Success {
			t.Fatalf("the group was not created: %v", res.Error)
		}
		synctest.Wait()

		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		var updates []*corev1.ObserveChatResponse
		key := canon.FormatChatKey("testnet", string(account.ID), string(portal.ID))
		go func() {
			err := c.Services.Chat.ObserveChat(ctx, &corev1.ObserveChatRequest{ChatKey: key},
				func(update *corev1.ObserveChatResponse) error {
					updates = append(updates, update)
					return nil
				})
			if !errors.Is(err, context.Canceled) {
				t.Errorf("chat observation ended with %v", err)
			}
		}()
		expectTyping := func(want ...string) {
			synctest.Wait()
			if len(updates) != 1 || len(updates[0].GetRows()) != 1 {
				t.Fatalf("got %d chat updates; want one update with one row, with typists %v", len(updates), want)
			}
			checkTypists(t, updates[0].GetRows()[0], want)
			updates = nil
		}
		reportTyping := func(name string, timeout time.Duration) {
			if res := account.QueueRemoteEvent(&simplevent.Typing{
				EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventTyping, PortalKey: portal,
					Sender: bridgev2.EventSender{Sender: networkid.UserID(name)}},
				Timeout: timeout, Type: bridgev2.TypingTypeText,
			}); !res.Success {
				t.Fatalf("the typing event was not handled: %v", res.Error)
			}
		}

		const timeout = 10 * time.Second
		expectTyping()
		reportTyping("Alice", timeout)
		expectTyping("Alice")
		time.Sleep(time.Second)
		reportTyping("Bob", timeout)
		expectTyping("Alice", "Bob")
		checkTypists(t, app.ReadChat(t, c.Services.Chat, key), []string{"Alice", "Bob"})

		time.Sleep(time.Second)
		reportTyping("Alice", timeout)
		synctest.Wait()
		time.Sleep(timeout - 2*time.Second)
		synctest.Wait()
		if len(updates) != 0 {
			t.Fatalf("refreshing Alice's typing sent %d updates before the new timeout; want none", len(updates))
		}
		reportTyping("Bob", 0)
		expectTyping("Alice")
		time.Sleep(2 * time.Second)
		expectTyping()
	})
}

func checkTypists(t *testing.T, row *corev1.ChatRow, want []string) {
	var got []string
	for _, typist := range row.GetTyping() {
		got = append(got, typist.GetName())
	}
	if !slices.Equal(got, want) {
		t.Fatalf("chat bar typists = %v; want %v", got, want)
	}
}
