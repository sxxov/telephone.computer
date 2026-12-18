package account

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"path/filepath"
	"strconv"
	"sync/atomic"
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
	"telephone.computer/shared/logging"
)

const sharedGroup networkid.PortalID = "group"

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
	// drops counts the service's calls of the lifecycle's RestartBridge, each of which asked to drop the network file;
	// a call that did not ask fails the test.
	drops atomic.Int32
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
	testnet := &network.Connector{ID: "testnet", Groups: []networkid.PortalID{sharedGroup},
		Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return chatter{client} }}
	matrix := bridge.New(s, t.TempDir(), logging.New(io.Discard)).SetIsShared(testnet.IsShared)
	db := network.Database.Open(t)
	built, err := bridge.Build(db, matrix, testnet, bridge.BuildConfig(), logging.New(io.Discard))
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
	u := &linkedBridge{store: s, bridge: br.Bridge, login: br.Accounts[0], client: client}
	u.service = New(func() (*bridgev2.Bridge, *sql.DB, error) { return br.Bridge, db, nil },
		func() (*store.Store, error) { return s, nil }, func() map[string]string { return nil },
		func(_ context.Context, closeLinks func(), drop bool) error {
			if !drop {
				t.Error("unlink restarted the bridge without dropping the network file")
			}
			closeLinks()
			u.drops.Add(1)
			return nil
		}, logging.New(io.Discard))
	for n := range chats {
		makePortalRoom(t, u.login, u.makePortalKey(n))
	}
	u.login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnected})
	return u
}

func makePortalRoom(t testing.TB, login *bridgev2.UserLogin, key networkid.PortalKey) {
	ctx := t.Context()
	portal, err := login.Bridge.GetPortalByKey(ctx, key)
	if err != nil {
		t.Fatal(err)
	}
	if err := portal.CreateMatrixRoom(ctx, login, &bridgev2.ChatInfo{Name: new("a chat"),
		Members: &bridgev2.ChatMemberList{IsFull: true}}); err != nil {
		t.Fatal(err)
	}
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
// rows from core.sqlite, where no state the logout sends afterwards writes them back. An account whose logout ended
// before its erase did is still erased by its key; a key that names no account changes nothing.
func TestUnlinkLogsOutThroughBridgev2AndLeavesNoRowBehind(t *testing.T) {
	t.Parallel()
	type left struct {
		portal, chat bool  // the chat's portal in bridgev2, and its row in core.sqlite
		accounts     int   // account rows in core.sqlite
		loggedOut    int32 // how many times the network was told of a logout
	}
	unlink := func(t *testing.T, u *linkedBridge, login string) {
		key := canon.FormatAccountKey("testnet", login)
		if _, err := u.service.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: key}); err != nil {
			t.Fatal(err)
		}
	}
	for name, tc := range map[string]struct {
		unlink func(t *testing.T, u *linkedBridge)
		want   left
	}{
		"unlinked": {want: left{loggedOut: 1}, unlink: func(t *testing.T, u *linkedBridge) {
			unlink(t, u, string(u.login.ID))
		}},
		"logged out before portal cleanup": {want: left{accounts: 1, loggedOut: 1},
			unlink: func(t *testing.T, u *linkedBridge) {
				ctx := t.Context()
				other, err := u.login.User.NewLogin(ctx, &database.UserLogin{ID: "other"}, nil)
				if err != nil {
					t.Fatal(err)
				}
				key := networkid.PortalKey{ID: u.makePortalKey(0).ID, Receiver: other.ID}
				makePortalRoom(t, other, key)

				u.login.Delete(ctx, status.BridgeState{StateEvent: status.StateLoggedOut},
					bridgev2.DeleteOpts{LogoutRemote: true, DontCleanupRooms: true})
				synctest.Wait()
				unlink(t, u, string(u.login.ID))
				portal, err := u.bridge.GetExistingPortalByKey(ctx, key)
				if err != nil || portal == nil || portal.MXID == "" {
					t.Fatalf("the other account's room must survive the retry: %v", err)
				}
			}},
		"an unknown key": {want: left{portal: true, chat: true, accounts: 1}, unlink: func(t *testing.T, u *linkedBridge) {
			unlink(t, u, "another")
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				u := startUnlinking(t, 1)
				synctest.Wait()
				if accounts, chat := u.readRows(t); len(accounts) != 1 || !chat {
					t.Fatalf("before the unlink core.sqlite has accounts %q and the chat %t; want the account's",
						accounts, chat)
				}
				tc.unlink(t, u)
				synctest.Wait()
				portal, err := u.bridge.GetExistingPortalByKey(t.Context(), u.makePortalKey(0))
				if err != nil {
					t.Fatal(err)
				}
				accounts, chat := u.readRows(t)
				got := left{portal: portal != nil, chat: chat, accounts: len(accounts), loggedOut: u.client.loggedOut.Load()}
				if got != tc.want {
					t.Errorf("after the unlink %+v is left; want %+v", got, tc.want)
				}
			})
		})
	}
}

// The canonical ID is used for a conversation's suggestion targets and is absent from the app-facing rows.
func TestUnlinkKeepsTheSharedGroupsCanonicalIDForTheRemainingAccount(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		u := startUnlinking(t, 0)
		ctx := t.Context()
		other, err := u.login.User.NewLogin(ctx, &database.UserLogin{ID: "other"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, login := range []*bridgev2.UserLogin{u.login, other} {
			makePortalRoom(t, login, networkid.PortalKey{ID: sharedGroup, Receiver: login.ID})
		}
		synctest.Wait()
		want := canon.FormatCanonicalID("testnet", string(u.login.ID), string(sharedGroup), true)
		for _, login := range []networkid.UserLoginID{u.login.ID, other.ID} {
			if got := readGroupCanonicalID(t, u, login); got != want {
				t.Fatal("both accounts must have the group's canonical ID before unlink")
			}
		}
		account := canon.FormatAccountKey("testnet", string(u.login.ID))
		if _, err := u.service.Unlink(ctx, &corev1.UnlinkRequest{AccountKey: account}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := readGroupCanonicalID(t, u, other.ID); got != want {
			t.Error("unlink changed the group's canonical ID for the remaining account")
		}
	})
}

// Unlink drops the network file only with the network's last account: never while another account on it remains, and
// once, asking for the drop, when the last goes.
func TestUnlinkDropsTheNetworkFileOnlyWithItsLastAccount(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		u := startUnlinking(t, 1)
		ctx := t.Context()
		other, err := u.login.User.NewLogin(ctx, &database.UserLogin{ID: "other"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		for i, login := range []networkid.UserLoginID{u.login.ID, other.ID} {
			key := canon.FormatAccountKey("testnet", string(login))
			if _, err := u.service.Unlink(ctx, &corev1.UnlinkRequest{AccountKey: key}); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
			if drops, want := u.drops.Load(), int32(i); drops != want {
				t.Errorf("after unlinking %d of 2 accounts the network file was dropped %d times; want %d", i+1, drops, want)
			}
		}
	})
}

// Unlinks run one at a time, from the load of the bridge to the restart: a retry sent while the first unlink of the
// network's last account still restarts the bridge loads only the bridge that restart reopens.
func TestASecondUnlinkLoadsTheBridgeOnlyOnceTheFirstHasRestartedIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		u := startUnlinking(t, 1)
		synctest.Wait()
		load := u.service.loadBridge
		var loads atomic.Int32
		u.service.loadBridge = func() (*bridgev2.Bridge, *sql.DB, error) {
			loads.Add(1)
			return load()
		}
		restarting, restarted := make(chan struct{}), make(chan struct{})
		u.service.restartBridge = func(context.Context, func(), bool) error {
			close(restarting)
			<-restarted
			return nil
		}
		key := canon.FormatAccountKey("testnet", string(u.login.ID))
		unlink := func() {
			if _, err := u.service.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: key}); err != nil {
				t.Error(err)
			}
		}
		go unlink()
		<-restarting
		done := make(chan struct{})
		go func() {
			defer close(done)
			unlink()
		}()
		synctest.Wait()
		if got := loads.Load(); got != 1 {
			t.Errorf("a second unlink loaded the bridge while the first restarted it: %d loads; want 1", got)
		}
		u.service.restartBridge = func(context.Context, func(), bool) error { return nil }
		close(restarted)
		<-done
		if got := loads.Load(); got != 2 {
			t.Errorf("the second unlink loaded the bridge %d times in all; want once, after the restart", got-1)
		}
	})
}

func readGroupCanonicalID(t *testing.T, u *linkedBridge, login networkid.UserLoginID) string {
	ctx := t.Context()
	portal, err := u.bridge.GetExistingPortalByKey(ctx, networkid.PortalKey{ID: sharedGroup, Receiver: login})
	if err != nil || portal == nil || portal.MXID == "" {
		t.Fatalf("the group must have a bridged room: %v", err)
	}
	key := canon.FormatChatKey("testnet", string(login), string(portal.ID))
	var chat coredb.Chat
	if err := u.store.Read(ctx, func(q *coredb.Queries) error {
		var err error
		chat, err = q.LoadChat(ctx, key)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return canon.FormatCanonicalID("testnet", string(login), string(portal.ID), chat.Shared)
}
