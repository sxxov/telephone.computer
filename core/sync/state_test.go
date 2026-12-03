package sync

import (
	"errors"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/stub"
)

// other is a second chat of the account's.
const other = "9f2b4c1d0e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c"

// makeAssigned returns the chats of keys, as a state at version 1, under the ETag "1", assigns them, holding for no
// time.
func makeAssigned(keys ...string) AssignedState {
	return buildAssigned(backend.MakePaidState(1, keys...), `"1"`, time.Time{})
}

// The chats assigned are those the server funds now (GetStateResponse.funded): every chat under Select All, or the
// funded keys. A Space the answer lists assigns nothing of its own, whatever its entitlement says: the server alone
// decides what is paid for at now.
func TestTheChatsAssignedAreThoseTheServerFunds(t *testing.T) {
	t.Parallel()
	listed := []*apiv1.Space{{Id: "s", Entitlement: &apiv1.Entitlement{}, Chats: []string{backend.ChatKey, other}}}
	for name, tc := range map[string]struct {
		funded *apiv1.FundedChats
		funds  []string // of backend.ChatKey's chat and other's
		every  bool
	}{
		"the funded chats": {funded: &apiv1.FundedChats{Keys: []string{backend.ChatKey}},
			funds: []string{backend.ChatKey}},
		"Select All funded": {funded: &apiv1.FundedChats{SelectAll: true}, funds: []string{backend.ChatKey, other},
			every: true},
		"nothing funded":      {funded: &apiv1.FundedChats{}},
		"no funded chats yet": {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got := buildAssigned(&apiv1.GetStateResponse{StateVersion: 7, Spaces: listed, Funded: tc.funded}, `"e"`, time.Time{})
			var funds []string
			for _, key := range []string{backend.ChatKey, other} {
				if got.funded.IsFunded(key) {
					funds = append(funds, key)
				}
			}
			if !slices.Equal(funds, tc.funds) || got.funded.Every() != tc.every || got.etag != `"e"` {
				t.Errorf("assignedBy = %+v; want it to fund %q, every chat %t, under the ETag \"e\"", got, tc.funds, tc.every)
			}
		})
	}
}

// The device keeps the state it read, and names its ETag in the next read, a restart of the core's in between: Not
// Modified keeps the chats it assigns.
func TestRefreshKeepsTheStateAndNamesItsETag(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		paid := backend.MakePaidState(7, backend.ChatKey)
		tag, err1 := backend.DeriveETag(paid)
		first, err2 := backend.AnswerState("", paid, time.Minute)
		unchanged, err3 := backend.AnswerState(tag, nil, time.Minute)
		if err := errors.Join(err1, err2, err3); err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		for i, e := range []stub.Exchange{first, unchanged} {
			got, err := newSync(s, stub.New(t, e).Transport, app.Host{Token: "t"}).RefreshState(t.Context())
			if err != nil || !got.funded.IsFunded(backend.ChatKey) || got.funded.IsFunded(other) || got.etag != tag {
				t.Errorf("refresh %d = %+v, %v; want backend.ChatKey's chat under the ETag %s", i+1, got, err, tag)
			}
		}
	})
}

// both is the JSON array of backend.ChatKey's chat and other's, as the planner reads keys.
const both = `["` + backend.ChatKey + `","` + other + `"]`

// listQueued returns the key of each of backend.ChatKey's chat and other's that has a window waiting, in that order.
func listQueued(t *testing.T, s *store.Store) []string {
	var keys []string
	if err := s.Read(t.Context(), func(q *coredb.Queries) error {
		for _, key := range []string{backend.ChatKey, other} {
			next, err := q.FindNextUpload(t.Context(), `["`+key+`"]`)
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
// Each case reads a state that assigns both chats, plans both, then reads a newer state that funds the chats it names,
// and says which chats still have a window waiting and a plan.
func TestANewStateForgetsWhatItNoLongerAssigns(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		user  string   // whose the newer state is
		funds []string // the chats the newer state funds
		kept  []string
	}{
		"the same user's state forgets the chat it no longer assigns": {user: backend.User,
			funds: []string{backend.ChatKey}, kept: []string{backend.ChatKey}},
		"the same user's state that funds no chat forgets every chat": {user: backend.User},
		"another user's state forgets every chat":                     {user: "u-2", funds: []string{backend.ChatKey}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey, other}, makeArrivals("M1")...)); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), func(q *coredb.Queries) error {
					_, err := insertLine(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
					return err
				}); err != nil {
					t.Fatal(err)
				}
				paid := backend.MakePaidState(7, backend.ChatKey, other)
				newer := backend.MakePaidState(8, tc.funds...)
				newer.UserId = tc.user
				tag, err1 := backend.DeriveETag(paid)
				first, err2 := backend.AnswerState("", paid, time.Minute)
				next, err3 := backend.AnswerState(tag, newer, time.Minute)
				if err := errors.Join(err1, err2, err3); err != nil {
					t.Fatal(err)
				}
				windows := newSync(s, stub.New(t, first, next).Transport, app.Host{Token: "t"})
				if _, err := windows.RefreshState(t.Context()); err != nil {
					t.Fatal(err)
				}
				if err := windows.planChats(t.Context(), both, tag); err != nil {
					t.Fatal(err)
				}
				if got := listQueued(t, s); !slices.Equal(got, []string{backend.ChatKey, other}) {
					t.Fatalf("the chats with a window waiting are %q; want both", got)
				}
				if _, err := windows.RefreshState(t.Context()); err != nil {
					t.Fatal(err)
				}
				if got := listQueued(t, s); !slices.Equal(got, tc.kept) {
					t.Errorf("the chats with a window waiting are %q; want %q", got, tc.kept)
				}
				var chats []coredb.ListPlannedChatsRow
				if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
					chats, err = q.ListPlannedChats(t.Context(), both)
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

// A chat the server refused plans nothing while the device holds the answer it was refused on, Not Modified to a read
// again included. Another answer that funds it plans it afresh, from its first row, even at the same version: a
// Space's renewal changes the answer, and so its ETag, and bumps no version. The strict stub holds each pass to the one
// exchange it makes: the refused upload, none, then the window again.
func TestARefusedChatPlansAgainOnceAnotherAnswerFundsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seedChats([]string{backend.ChatKey}, makeArrivals("M1")...)); err != nil {
			t.Fatal(err)
		}
		lapsing := backend.MakePaidState(7, backend.ChatKey)
		lapsing.Spaces[0].Entitlement.Until = timestamppb.New(time.Now().Add(time.Hour))
		renewed := backend.MakePaidState(7, backend.ChatKey)
		renewed.Spaces[0].Entitlement.Until = timestamppb.New(time.Now().Add(31 * 24 * time.Hour))
		tag, err := backend.DeriveETag(lapsing)
		if err != nil {
			t.Fatal(err)
		}
		first, err1 := backend.AnswerState("", lapsing, time.Minute)
		refused, err2 := backend.RefuseUpload(prepareUpload("M1"), connect.CodePermissionDenied, nil)
		unchanged, err3 := backend.AnswerState(tag, nil, time.Minute)
		again, err4 := backend.AnswerState(tag, renewed, time.Minute)
		acknowledged, err5 := backend.AnswerUpload(prepareUpload("M1"), backend.Receipt)
		if err := errors.Join(err1, err2, err3, err4, err5); err != nil {
			t.Fatal(err)
		}
		windows := newSync(s, stub.New(t, first, refused, unchanged, again, acknowledged).Transport,
			app.Host{Token: "t"})
		for range 3 {
			assigned, err := windows.RefreshState(t.Context())
			if err != nil {
				t.Fatal(err)
			}
			if _, err := windows.Pass(t.Context(), assigned, true); err != nil {
				t.Fatal(err)
			}
		}
	})
}
