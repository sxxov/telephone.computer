package store

import (
	"slices"
	"testing"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

func TestAChatInTwoSpacesNamesBothInTheStatesOrder(t *testing.T) {
	t.Parallel()
	spaces := NewSpaces(&apiv1.GetStateResponse{Spaces: []*apiv1.Space{
		{Id: "work", Name: "Work", Chats: []string{"chat-a", "chat-b"}},
		{Id: "family", Name: "Family", Chats: []string{"chat-c"}},
		{Id: "club", Name: "Club", Chats: []string{"chat-b", "chat-c"}},
	}})
	for name, tc := range map[string]struct {
		chat string
		want []SpaceRef
	}{
		"in two Spaces, not adjacent": {chat: "chat-b",
			want: []SpaceRef{{Key: "work", Name: "Work"}, {Key: "club", Name: "Club"}}},
		"in the later two":  {chat: "chat-c", want: []SpaceRef{{Key: "family", Name: "Family"}, {Key: "club", Name: "Club"}}},
		"in one":            {chat: "chat-a", want: []SpaceRef{{Key: "work", Name: "Work"}}},
		"in none":           {chat: "chat-z", want: nil},
		"an empty chat key": {chat: "", want: nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := spaces.ListHolding(tc.chat); !slices.Equal(got, tc.want) {
				t.Errorf("the Spaces holding the chat: got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestASpaceUnderSelectAllHoldsAChatLinkedAfterTheStateWasRead(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	if err := s.Write(t.Context(), seedChat); err != nil {
		t.Fatal(err)
	}
	spaces := NewSpaces(&apiv1.GetStateResponse{Spaces: []*apiv1.Space{
		{Id: "all", Name: "Everything", SelectAll: true},
		{Id: "some", Name: "Some", Chats: []string{"chat-a"}},
	}})
	listKeys := func(space string) []string {
		var keys []string
		err := s.Read(t.Context(), func(q *coredb.Queries) (err error) {
			keys, err = spaces.ListKeys(t.Context(), q, space)
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		return keys
	}
	if got := listKeys("all"); !slices.Equal(got, []string{seedKey}) {
		t.Fatalf("the Select All Space's chats: got %v, want the seeded chat", got)
	}
	later := formatInboxKey("linked-later")
	if err := s.Write(t.Context(), writeChats(inboxChat{id: "linked-later", title: "Later"})); err != nil {
		t.Fatal(err)
	}
	if got := listKeys("all"); !slices.Equal(got, []string{seedKey, later}) {
		t.Errorf("the Select All Space's chats after a chat is linked: got %v, want both", got)
	}
	if got := spaces.ListHolding(later); len(got) != 1 || got[0].Key != "all" {
		t.Errorf("the Spaces holding the chat linked later: got %v, want the Select All Space alone", got)
	}
	if got := listKeys("some"); !slices.Equal(got, []string{"chat-a"}) {
		t.Errorf("the Space with named chats: got %v, want its own", got)
	}
	if got := listKeys("gone"); len(got) != 0 {
		t.Errorf("a Space the state does not name: got %v, want none", got)
	}
}

func TestNothingIsHeldBeforeTheStateIsFirstRead(t *testing.T) {
	t.Parallel()
	s := coreSQLite.Open(t)
	if err := s.Write(t.Context(), seedChat); err != nil {
		t.Fatal(err)
	}
	err := s.Read(t.Context(), func(q *coredb.Queries) error {
		state, _, err := ReadHeldState(t.Context(), q)
		if err != nil {
			return err
		}
		for name, spaces := range map[string]Spaces{"the zero Spaces": {}, "those of the empty state": NewSpaces(state)} {
			if got := spaces.ListHolding(seedKey); len(got) != 0 {
				t.Errorf("%s hold the chat in %v, want none", name, got)
			}
			keys, err := spaces.ListKeys(t.Context(), q, "work")
			if err != nil || len(keys) != 0 {
				t.Errorf("%s list the chats %v (%v), want none", name, keys, err)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// All's Space is the first Space holding the chat that the state shows paid when asked: one never paid, or past its
// paid period's end, is passed over, and a chat whose Spaces are all unpaid has none.
func TestAllsSpaceIsTheFirstPaidSpaceHoldingTheChat(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	ended := &apiv1.Entitlement{Until: timestamppb.New(now.Add(-time.Second))}
	running := &apiv1.Entitlement{Until: timestamppb.New(now.Add(time.Hour))}
	spaces := NewSpaces(&apiv1.GetStateResponse{Spaces: []*apiv1.Space{
		{Id: "never", Chats: []string{"chat-a", "chat-b", "chat-c"}},
		{Id: "lapsed", Entitlement: ended, Chats: []string{"chat-a", "chat-c"}},
		{Id: "running", Entitlement: running, Chats: []string{"chat-a"}},
		{Id: "endless", Entitlement: &apiv1.Entitlement{}, SelectAll: true},
	}})
	for name, tc := range map[string]struct {
		chat string
		want string // "" for none
	}{
		"the first paid of several": {chat: "chat-a", want: "running"},
		"a paid Select All":         {chat: "chat-b", want: "endless"},
		"a chat no Space names":     {chat: "chat-z", want: "endless"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, paid := spaces.FindAllViewSpace(tc.chat, now)
			if got.Key != tc.want || !paid {
				t.Errorf("All's Space: got %q (%t), want %q", got.Key, paid, tc.want)
			}
		})
	}
	unpaid := NewSpaces(&apiv1.GetStateResponse{Spaces: []*apiv1.Space{
		{Id: "never", Chats: []string{"chat-a"}},
		{Id: "lapsed", Entitlement: ended, Chats: []string{"chat-a"}},
	}})
	if got, paid := unpaid.FindAllViewSpace("chat-a", now); paid {
		t.Errorf("a chat whose Spaces are all unpaid has All's Space %q; want none", got.Key)
	}
	if got, paid := (Spaces{}).FindAllViewSpace("chat-a", now); paid {
		t.Errorf("before the state is first read, All's Space is %q; want none", got.Key)
	}
}

// A Space holds a chat it names or covers under Select All, paid or not; a Space the state does not name holds none.
func TestASpaceHoldsTheChatsItNamesPaidOrNot(t *testing.T) {
	t.Parallel()
	spaces := NewSpaces(&apiv1.GetStateResponse{Spaces: []*apiv1.Space{
		{Id: "unpaid", Chats: []string{"chat-a"}},
		{Id: "all", Entitlement: &apiv1.Entitlement{}, SelectAll: true},
	}})
	for name, tc := range map[string]struct {
		space, chat string
		want        bool
	}{
		"named by an unpaid Space":      {space: "unpaid", chat: "chat-a", want: true},
		"not named by it":               {space: "unpaid", chat: "chat-b"},
		"covered by Select All":         {space: "all", chat: "chat-b", want: true},
		"in a Space the state lacks":    {space: "gone", chat: "chat-a"},
		"an empty key in a named Space": {space: "unpaid", chat: ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := spaces.HoldsChat(tc.space, tc.chat); got != tc.want {
				t.Errorf("HoldsChat(%q, %q) = %t, want %t", tc.space, tc.chat, got, tc.want)
			}
		})
	}
}
