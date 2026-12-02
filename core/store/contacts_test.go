package store

import (
	"context"
	"errors"
	"slices"
	"testing"
	"testing/synctest"

	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// observeListed runs ObserveContacts on testNetwork's contacts as its connector listed them, as observeUpdates does.
func observeListed(t testing.TB, s *Store, limit uint32,
	contacts ...ListedContact) <-chan observed[*corev1.ObserveContactsResponse] {
	return observeUpdates(t, func(ctx context.Context, send func(*corev1.ObserveContactsResponse) error) error {
		return s.ObserveContacts(ctx, testNetwork, contacts, limit, send)
	})
}

// observeContacts is observeListed on contacts listed by id alone, so each is drawn from their person row.
func observeContacts(t testing.TB, s *Store, limit uint32,
	ids ...string) <-chan observed[*corev1.ObserveContactsResponse] {
	contacts := make([]ListedContact, len(ids))
	for i, id := range ids {
		contacts[i] = ListedContact{ID: id}
	}
	return observeListed(t, s, limit, contacts...)
}

// listContactNames lists each row's name, in order.
func listContactNames(rows []*corev1.ContactRow) []string {
	names := make([]string, len(rows))
	for i, row := range rows {
		names[i] = row.Name
	}
	return names
}

// contactRowCases are the picker's rows, each from one contact of testNetwork's, as their person row (none when it is
// empty) and the connector's listing have them; want leaves out the key, the contact's id, which every case shares.
var contactRowCases = map[string]struct {
	person coredb.SetPersonParams
	listed ListedContact
	want   *corev1.ContactRow
}{
	"a listed contact the phone has never chatted with": {
		listed: ListedContact{Name: "Chen Wei", Number: "+60333", Avatar: "mxc://example/chen"},
		want: &corev1.ContactRow{Name: "Chen Wei", Initials: "CW", Detail: "+60333",
			Avatar: "mxc://example/chen"}},
	"a person row over the listing": {
		person: coredb.SetPersonParams{Name: "Robert Tan", Pn: "+60444"},
		listed: ListedContact{Name: "Bob", Number: "+60444"},
		want:   &corev1.ContactRow{Name: "Robert Tan", Initials: "RT", Detail: "+60444"}},
	"a saved contact, with their picture and number": {
		person: coredb.SetPersonParams{Name: "Aisyah Rahman", Pn: "+60111", Avatar: "mxc://example/aisyah"},
		want: &corev1.ContactRow{Name: "Aisyah Rahman", Initials: "AR", Detail: "+60111",
			Avatar: "mxc://example/aisyah"}},
	"a contact with a name and no number": {
		person: coredb.SetPersonParams{Name: "Bobby"},
		want:   &corev1.ContactRow{Name: "Bobby", Initials: "B"}},
	"a contact known only by their number": {
		person: coredb.SetPersonParams{Pn: "+60 12-345 6789"},
		want:   &corev1.ContactRow{Name: "+60 12-345 6789"}},
}

func TestEachContactRowCarriesWhatThePickerDraws(t *testing.T) {
	t.Parallel()
	for name, tc := range contactRowCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if person := tc.person; person != (coredb.SetPersonParams{}) {
					person.Network, person.ID = testNetwork, "contact"
					if err := s.Write(t.Context(), writePeople(person)); err != nil {
						t.Fatal(err)
					}
				}
				listed := tc.listed
				listed.ID = "contact"
				snapshot, err := receiveNext(observeListed(t, s, 50, listed))
				if rows := snapshot.GetRows(); err != nil || !snapshot.GetSnapshot() || len(rows) != 1 {
					t.Fatalf("got the snapshot %v (%v), want one row", snapshot, err)
				}
				want := proto.CloneOf(tc.want)
				want.Key = "contact"
				if got := snapshot.GetRows()[0]; !proto.Equal(got, want) {
					t.Errorf("got the row %v, want %v", got, want)
				}
			})
		})
	}
}

// The picker lists the people the connector named, by name whatever its case, up to its limit (none for a limit of 0);
// a person the connector did not name, one of another network's, and one with neither name nor number are not listed.
func TestThePickerListsTheConnectorsContactsByNameToItsLimit(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writePeople(
			coredb.SetPersonParams{Network: testNetwork, ID: "zed", Name: "Zed"},
			coredb.SetPersonParams{Network: testNetwork, ID: "amy", Name: "amy"},
			coredb.SetPersonParams{Network: testNetwork, ID: "bob", Name: "Bob"},
			coredb.SetPersonParams{Network: testNetwork, ID: "nameless"},
			coredb.SetPersonParams{Network: testNetwork, ID: "stranger", Name: "Al"},
			coredb.SetPersonParams{Network: "othernet", ID: "carl", Name: "Carl"},
		)); err != nil {
			t.Fatal(err)
		}
		listed := []string{"zed", "amy", "bob", "nameless", "carl", "unknown"}
		for limit, want := range map[uint32][]string{50: {"amy", "Bob", "Zed"}, 2: {"amy", "Bob"}, 0: {}} {
			snapshot, err := receiveNext(observeContacts(t, s, limit, listed...))
			if got := listContactNames(snapshot.GetRows()); err != nil || !snapshot.GetSnapshot() ||
				!slices.Equal(got, want) {
				t.Errorf("limit %d: got the snapshot %v (%v), want %v", limit, got, err, want)
			}
		}
	})
}

// A contact's rename reaches the picker as an update, their letters with it; a write to a person the picker does not
// list sends it nothing.
func TestARenameUpdatesTheContactAndTheirInitials(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writePeople(
			coredb.SetPersonParams{Network: testNetwork, ID: "contact", Name: "Bobby"},
			coredb.SetPersonParams{Network: testNetwork, ID: "other", Name: "Other"},
		)); err != nil {
			t.Fatal(err)
		}
		updates := observeContacts(t, s, 50, "contact")
		snapshot, err := receiveNext(updates)
		if err != nil || len(snapshot.GetRows()) != 1 {
			t.Fatalf("got the snapshot %v (%v), want one row", snapshot, err)
		}
		if err := s.Write(t.Context(), writePeople(
			coredb.SetPersonParams{Network: testNetwork, ID: "other", Name: "Others"})); err != nil {
			t.Fatal(err)
		}
		if update, err := receiveNext(updates); !errors.Is(err, errNoUpdate) {
			t.Errorf("got %v (%v) for another person's rename, want nothing", update, err)
		}
		if err := s.Write(t.Context(), writePeople(
			coredb.SetPersonParams{Network: testNetwork, ID: "contact", Name: "Robert Tan"})); err != nil {
			t.Fatal(err)
		}
		update, err := receiveNext(updates)
		if got := describeNamed(update.GetSnapshot(), listKeys(update.GetRows()), update.GetChanges(), func(k string) string { return k }); err != nil || got != "update contact" || len(update.GetRows()) != 1 ||
			update.GetRows()[0].Name != "Robert Tan" || update.GetRows()[0].Initials != "RT" {
			t.Errorf("got %q %v (%v), want update contact, named Robert Tan with RT", got, update.GetRows(), err)
		}
	})
}

// A listing that names one contact twice, which bridgev2 does not rule out, lists them once, as its first entry has
// them, so every row's key is unique, as Diff and the apps' lists require.
func TestAContactListedTwiceIsListedOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		snapshot, err := receiveNext(observeListed(t, s, 50, ListedContact{ID: "amy", Name: "Amy"},
			ListedContact{ID: "bob", Name: "Bob"}, ListedContact{ID: "amy", Name: "Amy Lim"}))
		if got := listKeys(snapshot.GetRows()); err != nil || !slices.Equal(got, []string{"amy", "bob"}) ||
			snapshot.GetRows()[0].Name != "Amy" {
			t.Errorf("got the snapshot %v (%v), want amy, named Amy, then bob", snapshot.GetRows(), err)
		}
	})
}

// The picker names a contact as the inbox names the same person, a group message's sender, by the one name rule
// (person.display_name): their name, else their number. The picker spells the rule again over its listing, so this
// ties the two together.
func TestThePickerNamesAPersonAsTheInboxDoes(t *testing.T) {
	t.Parallel()
	for name, person := range map[string]coredb.SetPersonParams{
		"with a name":        {Network: testNetwork, ID: "dina", Name: "Dina", Pn: "+60555"},
		"with only a number": {Network: testNetwork, ID: "eve", Pn: "+60666"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := coreSQLite.Open(t)
				if err := s.Write(t.Context(), writeChats(inboxChat{id: "team", title: "Team",
					messages: []coredb.InsertMessageParams{makeMessage(person.ID, 1000, "hi")}})); err != nil {
					t.Fatal(err)
				}
				if err := s.Write(t.Context(), writePeople(person)); err != nil {
					t.Fatal(err)
				}
				inbox, err := receiveNext(observeInbox(t, s, corev1.InboxFilter_INBOX_FILTER_ALL))
				if err != nil || len(inbox.GetRows()) != 1 {
					t.Fatalf("got the inbox %v (%v), want the one chat", inbox, err)
				}
				picker, err := receiveNext(observeContacts(t, s, 50, person.ID))
				if err != nil || len(picker.GetRows()) != 1 {
					t.Fatalf("got the picker %v (%v), want the one contact", picker, err)
				}
				sender := inbox.GetRows()[0].GetPreview().GetMessage().GetSummary().GetSenderName()
				if got := picker.GetRows()[0].Name; got != sender || sender == "" {
					t.Errorf("the picker names them %q and the inbox %q, want one name", got, sender)
				}
			})
		})
	}
}
