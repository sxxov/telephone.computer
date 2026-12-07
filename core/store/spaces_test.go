package store

import (
	"slices"
	"testing"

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
