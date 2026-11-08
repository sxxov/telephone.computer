package sync

import (
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
)

// stateURL is GetState's URL as the client calls it, with HTTP GET.
const stateURL = server + apiv1connect.StateServiceGetStateProcedure + "?connect=v1&base64=1&encoding=proto&message="

// other is a second chat of the account's.
const other = "9f2b4c1d0e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c"

// paid is a state at version whose one Space, paid for with no end, assigns keys.
func paid(version uint64, keys ...string) *apiv1.GetStateResponse {
	return &apiv1.GetStateResponse{StateVersion: version,
		Spaces: []*apiv1.Space{{Id: "s", Entitlement: &apiv1.Entitlement{}, Chats: keys}}}
}

// assigned is the chats of keys, as a state at version 1 assigns them.
func assigned(keys ...string) Assigned { return assignedBy(paid(1, keys...), time.Now()) }

// stated is the server answering a GetState whose If-None-Match names etag ("" for none) with state, under its
// version's ETag, or, when state is nil, with Not Modified.
func stated(etag string, state *apiv1.GetStateResponse) (httpstub.Exchange, error) {
	named := func(header http.Header, _ []byte) error {
		if got := header.Get("If-None-Match"); got != etag {
			return fmt.Errorf("If-None-Match is %q, want %q", got, etag)
		}
		return nil
	}
	if state == nil {
		return httpstub.Checked(http.MethodGet, stateURL, named,
			httpstub.Response{Status: http.StatusNotModified, Header: http.Header{"Etag": {etag}}}), nil
	}
	body, err := proto.Marshal(state)
	return httpstub.Checked(http.MethodGet, stateURL, named, httpstub.Response{Status: http.StatusOK,
		Header: http.Header{"Content-Type": {"application/proto"},
			"Etag": {strconv.Quote(strconv.FormatUint(state.GetStateVersion(), 10))}}, Body: body}), err
}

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
			Chats: []string{chatKey}}}, keys: []string{chatKey}},
		"a Space paid for with no end": {spaces: []*apiv1.Space{{Entitlement: &apiv1.Entitlement{},
			Chats: []string{chatKey}}}, keys: []string{chatKey}},
		"a Space whose paid period ended":  {spaces: []*apiv1.Space{{Entitlement: until(now), Chats: []string{chatKey}}}},
		"a Space not paid for":             {spaces: []*apiv1.Space{{Chats: []string{chatKey}, SelectAll: true}}},
		"Select All in a Space paid for":   {spaces: []*apiv1.Space{{Entitlement: &apiv1.Entitlement{}, SelectAll: true}}, all: true},
		"a chat of two Spaces counts once": {spaces: []*apiv1.Space{{Entitlement: &apiv1.Entitlement{}, Chats: []string{chatKey, other}}, {Entitlement: &apiv1.Entitlement{}, Chats: []string{other}}}, keys: []string{chatKey, other}},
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
		first, err := stated("", paid(7, chatKey))
		if err != nil {
			t.Fatal(err)
		}
		unchanged, err := stated(`"7"`, nil)
		if err != nil {
			t.Fatal(err)
		}
		s := coreSQLite.Open(t)
		for i, e := range []httpstub.Exchange{first, unchanged} {
			got, err := syncOf(t, s, httpstub.New(t, e).Transport, host{token: "t"}).Refresh(t.Context())
			if err != nil || !slices.Equal(got.keys, []string{chatKey}) || got.version != 7 {
				t.Errorf("refresh %d = %+v, %v; want chatKey's chat at version 7", i+1, got, err)
			}
		}
	})
}

// both is the JSON array of chatKey's chat and other's, as the planner reads keys.
const both = `["` + chatKey + `","` + other + `"]`

// queued is the key of each of chatKey's chat and other's that has a window waiting, in that order.
func queued(t *testing.T, s *store.Store) []string {
	var keys []string
	if err := s.Read(t.Context(), func(q *coredb.Queries) error {
		for _, key := range []string{chatKey, other} {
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

// A new state forgets the windows and the plan of each chat it no longer assigns.
func TestANewStateForgetsTheChatsItNoLongerAssigns(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{chatKey, other}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		if err := s.Write(t.Context(), func(q *coredb.Queries) error {
			_, err := inserted(t.Context(), q, other, line{id: "Q1", at: time.Now(), sender: alice, text: "hi"})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		first, err := stated("", paid(7, chatKey, other))
		if err != nil {
			t.Fatal(err)
		}
		next, err := stated(`"7"`, paid(8, chatKey))
		if err != nil {
			t.Fatal(err)
		}
		windows := syncOf(t, s, httpstub.New(t, first, next).Transport, host{token: "t"})
		if _, err := windows.Refresh(t.Context()); err != nil {
			t.Fatal(err)
		}
		if err := windows.plan(t.Context(), both, 7); err != nil {
			t.Fatal(err)
		}
		if got := queued(t, s); !slices.Equal(got, []string{chatKey, other}) {
			t.Fatalf("the chats with a window waiting are %q; want both", got)
		}
		if _, err := windows.Refresh(t.Context()); err != nil {
			t.Fatal(err)
		}
		if got := queued(t, s); !slices.Equal(got, []string{chatKey}) {
			t.Errorf("the chats with a window waiting are %q; want chatKey's alone", got)
		}
		var chats []coredb.PlannedChatsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			chats, err = q.PlannedChats(t.Context(), both)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		for _, chat := range chats {
			if planned := chat.LiveFrom.Valid; planned != (chat.Key == chatKey) {
				t.Errorf("chat %s planned: %t; want only chatKey's", chat.Key, planned)
			}
		}
	})
}

// A chat the server refused plans nothing on the state that listed it, nor on another of its version; a newer state
// that lists it plans it afresh, from its first row.
func TestARefusedChatPlansAgainOnceNewerStateListsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), seeded([]string{chatKey}, arrived("M1")...)); err != nil {
			t.Fatal(err)
		}
		windows := syncOf(t, s, httpstub.New(t).Transport, host{token: "t"})
		keys := `["` + chatKey + `"]`
		if err := windows.plan(t.Context(), keys, 7); err != nil {
			t.Fatal(err)
		}
		var chats []coredb.PlannedChatsRow
		if err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			chats, err = q.PlannedChats(t.Context(), keys)
			return err
		}); err != nil || len(chats) != 1 {
			t.Fatalf("PlannedChats = %v, %v; want chatKey's chat", chats, err)
		}
		if err := windows.refuseChat(t.Context(), chats[0].ID, 7); !errors.Is(err, errNotAssigned) {
			t.Fatalf("refuseChat = %v; want errNotAssigned", err)
		}
		for _, tc := range []struct {
			version uint64
			want    []string
		}{{7, nil}, {7, nil}, {8, []string{chatKey}}} {
			if err := windows.plan(t.Context(), keys, tc.version); err != nil {
				t.Fatal(err)
			}
			if got := queued(t, s); !slices.Equal(got, tc.want) {
				t.Errorf("at version %d, the chats with a window waiting are %q; want %q", tc.version, got, tc.want)
			}
		}
	})
}
