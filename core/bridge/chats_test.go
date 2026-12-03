package bridge

import (
	"database/sql"
	"encoding/json"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/templates"
)

// makeChatResync returns the network sending a chat's info anew.
func makeChatResync(key networkid.PortalKey, n int, info bridgev2.ChatInfo) *simplevent.ChatResync {
	return &simplevent.ChatResync{EventMeta: makeEventMeta(key, bridgev2.RemoteEventChatResync, bridgev2.EventSender{}, n),
		ChatInfo: &info}
}

// tagChatInfo returns chat info whose user-local part tags the chat, and mutes it until a time unless that is zero.
func tagChatInfo(tag event.RoomTag, mutedUntil time.Time) bridgev2.ChatInfo {
	local := &bridgev2.UserLocalPortalInfo{Tag: &tag}
	if !mutedUntil.IsZero() {
		local.MutedUntil = &mutedUntil
	}
	return bridgev2.ChatInfo{UserLocal: local}
}

func TestAChatTakesItsRoomsNameKindAndFeatures(t *testing.T) {
	t.Parallel()
	name, renamed, dmType := "Family", "The family", database.RoomTypeDM
	features := event.RoomFeatures{MaxTextLength: 65536, Reply: event.CapLevelFullySupported,
		Edit: event.CapLevelFullySupported, Reaction: event.CapLevelFullySupported, ReactionCount: 1}
	for caseName, tc := range map[string]struct {
		key    networkid.PortalKey
		info   bridgev2.ChatInfo
		events []bridgev2.RemoteEvent
		title  string
		kind   string
		shared bool
	}{
		"a group, which every login in it shares, is the chat of the login that saw it": {
			key: family, info: bridgev2.ChatInfo{Name: &name}, title: name, shared: true,
		},
		"a renamed group": {
			key: family, info: bridgev2.ChatInfo{Name: &name},
			events: []bridgev2.RemoteEvent{makeChatResync(family, 2, bridgev2.ChatInfo{Name: &renamed})}, title: renamed,
			shared: true,
		},
		"a DM, whose portal has a receiver, is not shared": {
			key: dm, info: bridgev2.ChatInfo{Type: &dmType}, kind: string(database.RoomTypeDM),
		},
	} {
		t.Run(caseName, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t),
				&world{info: tc.info, features: features})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(append([]bridgev2.RemoteEvent{makeMessage(tc.key, "m1", alice, 1, makeText("hi"))},
				tc.events...)...); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(t.Context(), tc.key)
			if err != nil {
				t.Fatal(err)
			}
			var capabilities event.RoomFeatures
			if err := json.Unmarshal([]byte(got.chat.Capabilities), &capabilities); err != nil {
				t.Fatal(err)
			}
			if got.chat.Title != tc.title || got.chat.Kind != tc.kind || capabilities.GetID() != features.GetID() {
				t.Errorf("title %q, kind %q, capabilities %s; want %q, %q and the network's features", got.chat.Title,
					got.chat.Kind, got.chat.Capabilities, tc.title, tc.kind)
			}
			if got.chat.Shared != tc.shared {
				t.Errorf("shared %t; want %t, which is the portal having no receiver", got.chat.Shared, tc.shared)
			}
		})
	}
}

// Each case runs in a bubble, whose clock starts at 2000-01-01 UTC: a mute ends a day later.
func TestTheNetworksTagsPinArchiveAndMuteTheChat(t *testing.T) {
	t.Parallel()
	later := time.Date(2000, 1, 2, 0, 0, 0, 0, time.UTC)
	for name, tc := range map[string]struct {
		made     bridgev2.ChatInfo
		events   []bridgev2.RemoteEvent
		pinned   bool
		archived bool
		muted    int64
	}{
		"untagged":           {},
		"pinned":             {made: tagChatInfo(PinnedTag, time.Time{}), pinned: true},
		"archived":           {made: tagChatInfo(ArchiveTag, time.Time{}), archived: true},
		"muted until a time": {made: tagChatInfo("", later), muted: later.UnixMilli()},
		"pinned, then archived": {
			made: tagChatInfo(PinnedTag, time.Time{}), archived: true,
			events: []bridgev2.RemoteEvent{makeChatResync(dm, 2, tagChatInfo(ArchiveTag, time.Time{}))},
		},
		"archived, then pinned": {
			made: tagChatInfo(ArchiveTag, time.Time{}), pinned: true,
			events: []bridgev2.RemoteEvent{makeChatResync(dm, 2, tagChatInfo(PinnedTag, time.Time{}))},
		},
		"pinned, then unpinned": {
			made:   tagChatInfo(PinnedTag, time.Time{}),
			events: []bridgev2.RemoteEvent{makeChatResync(dm, 2, tagChatInfo("", time.Time{}))},
		},
		"muted, then unmuted": {
			made:   tagChatInfo("", later),
			events: []bridgev2.RemoteEvent{makeChatResync(dm, 2, tagChatInfo("", time.UnixMilli(0)))},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{info: tc.made})
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(b.bridge.Stop)
				if err := b.send(append([]bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText("hi"))},
					tc.events...)...); err != nil {
					t.Fatal(err)
				}
				got, err := b.readChatRows(t.Context(), dm)
				if err != nil {
					t.Fatal(err)
				}
				if got.chat.PinnedRank.Valid != tc.pinned || got.chat.Archived != tc.archived ||
					got.chat.MutedUntil != tc.muted {
					t.Errorf("pinned %t, archived %t, muted until %d; want %t, %t, %d", got.chat.PinnedRank.Valid,
						got.chat.Archived, got.chat.MutedUntil, tc.pinned, tc.archived, tc.muted)
				}
			})
		})
	}
}

// bridgev2's TagRoom takes no tag order, so the chats sit by when each got its pinned tag, newest first: the lower
// pinned rank sits higher. A chat pinned again keeps its place, and a new message moves no pin.
func TestPinnedChatsSitByWhenEachGotItsPinnedTagNewestFirstSinceBridgev2GivesNoTagOrder(t *testing.T) {
	t.Parallel()
	pinned := tagChatInfo(PinnedTag, time.Time{})
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{info: pinned})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")), makeMessage(family, "m2", alice, 2, makeText("hi")),
		makeChatResync(dm, 3, pinned), makeMessage(dm, "m3", alice, 4, makeText("again"))); err != nil {
		t.Fatal(err)
	}
	first, err := b.readChatRows(t.Context(), family)
	if err != nil {
		t.Fatal(err)
	}
	second, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	if !first.chat.PinnedRank.Valid || !second.chat.PinnedRank.Valid ||
		first.chat.PinnedRank.Int64 >= second.chat.PinnedRank.Int64 {
		t.Errorf("the group, pinned last, has rank %+v and the DM %+v; want both pinned, the group first",
			first.chat.PinnedRank, second.chat.PinnedRank)
	}
}

// A chat deleted on the network goes with its rows.
func TestAChatDeletedOnTheNetworkIsGone(t *testing.T) {
	t.Parallel()
	b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")), &simplevent.ChatDelete{
		EventMeta: makeEventMeta(dm, bridgev2.RemoteEventChatDelete, me, 2)}); err != nil {
		t.Fatal(err)
	}
	if got, err := b.readChatRows(t.Context(), dm); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("rows %+v, %v; want none", got, err)
	}
}

// A login's state, as bridgev2 reports it, is its account's, with the name the network gave it.
func TestALoginsStateIsItsAccounts(t *testing.T) {
	t.Parallel()
	for name, state := range map[string]status.BridgeStateEvent{
		"connected":       status.StateConnected,
		"signed out":      status.StateBadCredentials,
		"failing to sync": status.StateTransientDisconnect,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b, err := start(t.Context(), coreSQLite.Open(t), templates.Empty.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			filled := status.BridgeState{StateEvent: state}.Fill(b.login)
			if err := b.bridge.Matrix.SendBridgeStatus(t.Context(), &filled); err != nil {
				t.Fatal(err)
			}
			var account coredb.Account
			err = b.store.Read(t.Context(), func(q *coredb.Queries) (err error) {
				account, err = q.FindLoginAccount(t.Context(), coredb.FindLoginAccountParams{Network: testNetwork,
					LoginID: string(login)})
				return err
			})
			if err != nil || account.State != string(state) || account.Name != "Me" {
				t.Errorf("account %+v, %v; want %s, named Me", account, err, state)
			}
		})
	}
}
