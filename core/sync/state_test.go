package sync

import (
	"errors"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/core/sync/windowtest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
)

// other is a second chat of the account's.
const other = "9f2b4c1d0e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c"

// assigned is the chats of keys, as a state at version 1 assigns them.
func assigned(keys ...string) Assigned { return assignedBy(windowtest.Paid(1, keys...), time.Now()) }

func TestTheChatsAssignedAreThoseOfSpacesPaidForNow(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 11, 9, 12, 0, 0, 0, time.UTC)
	until := func(at time.Time) *apiv1.Entitlement { return &apiv1.Entitlement{Until: timestamppb.New(at)} }
	for name, tc := range map[string]struct {
		spaces []*apiv1.Space
		keys   []string
		all    bool
	}{
		"a Space paid for until later": {spaces: []*apiv1.Space{{Entitlement: until(now.Add(time.Hour)),
			Chats: []string{windowtest.ChatKey}}}, keys: []string{windowtest.ChatKey}},
		"a Space paid for with no end": {spaces: []*apiv1.Space{{Entitlement: &apiv1.Entitlement{},
			Chats: []string{windowtest.ChatKey}}}, keys: []string{windowtest.ChatKey}},
		"a Space whose paid period ended":  {spaces: []*apiv1.Space{{Entitlement: until(now), Chats: []string{windowtest.ChatKey}}}},
		"a Space not paid for":             {spaces: []*apiv1.Space{{Chats: []string{windowtest.ChatKey}, SelectAll: true}}},
		"Select All in a Space paid for":   {spaces: []*apiv1.Space{{Entitlement: &apiv1.Entitlement{}, SelectAll: true}}, all: true},
		"a chat of two Spaces counts once": {spaces: []*apiv1.Space{{Entitlement: &apiv1.Entitlement{}, Chats: []string{windowtest.ChatKey, other}}, {Entitlement: &apiv1.Entitlement{}, Chats: []string{other}}}, keys: []string{windowtest.ChatKey, other}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got := assignedBy(&apiv1.GetStateResponse{StateVersion: 7, Spaces: tc.spaces}, now)
			if !slices.Equal(got.keys, tc.keys) || got.all != tc.all || got.version != 7 {
				t.Errorf("assignedBy = %+v; want keys %q, all %t, version 7", got, tc.keys, tc.all)
			}
		})
	}
}

// The device keeps the state it read, and names its ETag in the next read, a restart of the core's in between: Not
// Modified keeps the chats it assigns.
func TestRefreshKeepsTheStateAndNamesItsETag(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		first, err := windowtest.State("", windowtest.Paid(7, windowtest.ChatKey))
		if err != nil {
			t.Fatal(err)
		}
		unchanged, err := windowtest.State(`"7"`, nil)
		if err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		for i, e := range []httpstub.Exchange{first, unchanged} {
			got, err := syncOf(s, httpstub.New(t, e).Transport, windowtest.Host{Token: "t"}).Refresh(t.Context())
			if err != nil || !slices.Equal(got.keys, []string{windowtest.ChatKey}) || got.version != 7 {
				t.Errorf("refresh %d = %+v, %v; want windowtest.ChatKey's chat at version 7", i+1, got, err)
			}
		}
	})
}

// both is the JSON array of windowtest.ChatKey's chat and other's, as the planner reads keys.
const both = `["` + windowtest.ChatKey + `","` + other + `"]`

// queued is the key of each of windowtest.ChatKey's chat and other's that has a window waiting, in that order.
func queued(t *testing.T, s *store.Store) []string {
	var keys []string
	if err := s.Read(t.Context(), func(q *coredb.Queries) error {
		for _, key := range []string{windowtest.ChatKey, other} {
			next, err := q.NextUpload(t.Context(), `["`+key+`"]`)
			if err != nil {
				return err
			}
			if next != 0 {
				keys = append(keys, key)
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return keys
}

// A new state forgets the windows and the plan of each chat it no longer assigns. A state of another user's forgets
// every window and plan: they are the user's whose state the device held, and none goes to the next user's account.
// Each case reads a state that assigns both chats, plans both, then reads a newer state that assigns
// windowtest.ChatKey's alone, and says which chats still have a window waiting and a plan.
func TestANewStateForgetsWhatItNoLongerAssigns(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		user string // whose the newer state is
		kept []string
	}{
		"the same user's state forgets the chat it no longer assigns": {user: windowtest.User,
			kept: []string{windowtest.ChatKey}},
		"another user's state forgets every chat": {user: "u-2"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey, other}, arrived("M1")...)); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					_, err := inserted(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
					return err
				}); err != nil {
					t.Fatal(err)
				}
				first, err := windowtest.State("", windowtest.Paid(7, windowtest.ChatKey, other))
				if err != nil {
					t.Fatal(err)
				}
				newer := windowtest.Paid(8, windowtest.ChatKey)
				newer.UserId = tc.user
				next, err := windowtest.State(`"7"`, newer)
				if err != nil {
					t.Fatal(err)
				}
				windows := syncOf(s, httpstub.New(t, first, next).Transport, windowtest.Host{Token: "t"})
				if _, err := windows.Refresh(t.Context()); err != nil {
					t.Fatal(err)
				}
				if err := windows.plan(t.Context(), both, 7); err != nil {
					t.Fatal(err)
				}
				if got := queued(t, s); !slices.Equal(got, []string{windowtest.ChatKey, other}) {
					t.Fatalf("the chats with a window waiting are %q; want both", got)
				}
				if _, err := windows.Refresh(t.Context()); err != nil {
					t.Fatal(err)
				}
				if got := queued(t, s); !slices.Equal(got, tc.kept) {
					t.Errorf("the chats with a window waiting are %q; want %q", got, tc.kept)
				}
				var chats []coredb.PlannedChatsRow
				if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
					chats, err = q.PlannedChats(t.Context(), both)
					return err
				}); err != nil {
					t.Fatal(err)
				}
				for _, chat := range chats {
					if planned := chat.LiveFrom.Valid; planned != slices.Contains(tc.kept, chat.Key) {
						t.Errorf("chat %s planned: %t; want %t", chat.Key, planned, !planned)
					}
				}
			})
		})
	}
}

// A chat the server refused plans nothing on the state that listed it, nor on another of its version; a newer state
// that lists it plans it afresh, from its first row.
func TestARefusedChatPlansAgainOnceNewerStateListsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{windowtest.ChatKey}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		windows := syncOf(s, httpstub.New(t).Transport, windowtest.Host{Token: "t"})
		keys := `["` + windowtest.ChatKey + `"]`
		if err := windows.plan(t.Context(), keys, 7); err != nil {
			t.Fatal(err)
		}
		var chats []coredb.PlannedChatsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			chats, err = q.PlannedChats(t.Context(), keys)
			return err
		}); err != nil || len(chats) != 1 {
			t.Fatalf("PlannedChats = %v, %v; want windowtest.ChatKey's chat", chats, err)
		}
		if err := windows.refuseChat(t.Context(), chats[0].ID, 7); !errors.Is(err, errNotAssigned) {
			t.Fatalf("refuseChat = %v; want errNotAssigned", err)
		}
		for _, tc := range []struct {
			version uint64
			want    []string
		}{{7, nil}, {7, nil}, {8, []string{windowtest.ChatKey}}} {
			if err := windows.plan(t.Context(), keys, tc.version); err != nil {
				t.Fatal(err)
			}
			if got := queued(t, s); !slices.Equal(got, tc.want) {
				t.Errorf("at version %d, the chats with a window waiting are %q; want %q", tc.version, got, tc.want)
			}
		}
	})
}
