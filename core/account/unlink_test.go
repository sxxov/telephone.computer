package account

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"path/filepath"
	"strconv"
	"testing"
	"testing/synctest"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// chatter is a linked account's client whose chats bridgev2 can make rooms for, with no features.
type chatter struct{ *remote }

func (chatter) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	return &event.RoomFeatures{}
}

// linkedBridge is an account service over a bridge configured as the core's (bridge.BuildConfig), with one linked
// account, whose client is client, and its chats, in core.sqlite as store holds it.
type linkedBridge struct {
	service *Service
	bridge  *bridgev2.Bridge
	store   *store.Store
	login   *bridgev2.UserLogin
	client  *remote
}

// startUnlinking starts a linkedBridge whose account has as many chats as chats says, each made as bridgev2 makes a
// portal's room, and has sent its state, so its account row is written. It stops when t ends.
func startUnlinking(t testing.TB, chats int) *linkedBridge {
	ctx := t.Context()
	s, err := store.Open(ctx, filepath.Join(t.TempDir(), "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	client := &remote{}
	testnet := &network.Connector{ID: "testnet",
		Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return chatter{client} }}
	built, err := bridge.Build(templates.Empty.Open(t), bridge.New(s, t.TempDir(), logging.New(io.Discard)), testnet,
		bridge.BuildConfig(), logging.New(io.Discard))
	if err != nil {
		t.Fatal(err)
	}
	br, err := network.Start(ctx, built, bridge.Stop, bridge.UserID, database.UserLogin{ID: "account",
		RemoteName: "Me"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		br.Stop()
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	u := &linkedBridge{store: s, bridge: br.Bridge, login: br.Accounts[0], client: client,
		service: New(func() (*bridgev2.Bridge, error) { return br.Bridge, nil },
			func() (*store.Store, error) { return s, nil }, logging.New(io.Discard))}
	for n := range chats {
		portal, err := br.GetPortalByKey(ctx, u.makePortalKey(n))
		if err != nil {
			t.Fatal(err)
		}
		if err := portal.CreateMatrixRoom(ctx, u.login, &bridgev2.ChatInfo{Name: new("a chat"),
			Members: &bridgev2.ChatMemberList{IsFull: true}}); err != nil {
			t.Fatal(err)
		}
	}
	u.login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnected})
	return u
}

// makePortalKey is the key of the account's nth chat, a direct chat of its own.
func (u *linkedBridge) makePortalKey(n int) networkid.PortalKey {
	return networkid.PortalKey{ID: networkid.PortalID("chat" + strconv.Itoa(n)),
		Receiver: u.login.ID}
}

// readRows returns the account's logins in core.sqlite and whether its first chat has a row there.
func (u *linkedBridge) readRows(t testing.TB) (logins []string, chat bool) {
	err := u.store.Read(t.Context(), func(q *coredb.Queries) error {
		var err error
		if logins, err = q.ListAccountLogins(t.Context(), "testnet"); err != nil {
			return err
		}
		_, err = q.LoadChat(t.Context(), canon.FormatChatKey("testnet", string(u.login.ID), string(u.makePortalKey(0).ID)))
		chat = err == nil
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return logins, chat
}

// Unlink logs the account out of its network and deletes its chats through bridgev2's own cleanup, then erases its
// rows from core.sqlite, where no state the logout sends afterwards writes them back. A login deleted for bad
// credentials, as a ban or a checkpoint has bridgev2 do, keeps its chats for a relink.
func TestUnlinkLogsOutThroughBridgev2AndLeavesNoRowBehind(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		unlink   func(t *testing.T, u *linkedBridge)
		unlinked bool
	}{
		"unlinked": {unlinked: true, unlink: func(t *testing.T, u *linkedBridge) {
			key := canon.FormatAccountKey("testnet", string(u.login.ID))
			if _, err := u.service.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: key}); err != nil {
				t.Fatal(err)
			}
		}},
		"bad credentials": {unlink: func(_ *testing.T, u *linkedBridge) {
			u.login.Delete(context.Background(), status.BridgeState{StateEvent: status.StateBadCredentials},
				bridgev2.DeleteOpts{BlockingCleanup: true})
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				u := startUnlinking(t, 1)
				synctest.Wait()
				if logins, chat := u.readRows(t); len(logins) != 1 || !chat {
					t.Fatalf("before the unlink core.sqlite has logins %q and the chat %t; want the account's", logins, chat)
				}
				tc.unlink(t, u)
				synctest.Wait()
				portal, err := u.bridge.GetExistingPortalByKey(t.Context(), u.makePortalKey(0))
				if err != nil {
					t.Fatal(err)
				}
				if gone := portal == nil; gone != tc.unlinked {
					t.Errorf("bridgev2's portal is gone: %t; want %t", gone, tc.unlinked)
				}
				if _, chat := u.readRows(t); chat == tc.unlinked {
					t.Errorf("the chat's row is kept: %t; want %t", chat, !tc.unlinked)
				}
				if tc.unlinked {
					if logins, _ := u.readRows(t); len(logins) != 0 {
						t.Errorf("after the unlink core.sqlite has logins %q; want none", logins)
					}
					if out := u.client.loggedOut.Load(); out != 1 {
						t.Errorf("the network was told of the logout %d times; want once", out)
					}
				}
			})
		})
	}
}
