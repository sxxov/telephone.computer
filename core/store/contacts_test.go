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

// observeListed runs ObserveContacts on testNetwork's contacts as its connector listed them, as observing does.
func observeListed(ctx context.Context, s *Store, limit uint32,
	contacts ...Listed) <-chan observed[*corev1.ObserveContactsResponse] {
	return observing(ctx, func(ctx context.Context, send func(*corev1.ObserveContactsResponse) error) error {
		return s.ObserveContacts(ctx, testNetwork, contacts, limit, send)
	})
}

// observeContacts is observeListed on contacts listed by id alone, so each is drawn from their person row.
func observeContacts(ctx context.Context, s *Store, limit uint32,
	ids ...string) <-chan observed[*corev1.ObserveContactsResponse] {
	contacts := make([]Listed, len(ids))
	for i, id := range ids {
		contacts[i] = Listed{ID: id}
	}
	return observeListed(ctx, s, limit, contacts...)
}

// contactNames is each row's name, in order.
func contactNames(rows []*corev1.ContactRow) []string {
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
	listed Listed
	want   *corev1.ContactRow
}{
	"a listed contact the phone has never chatted with": {
		listed: Listed{Name: "Chen Wei", Number: "+60333", Avatar: "mxc://example/chen"},
		want: &corev1.ContactRow{Name: "Chen Wei", Initials: "CW", Detail: "+60333",
			Avatar: "mxc://example/chen"}},
	"a person row over the listing": {
		person: coredb.SetPersonParams{Name: "Robert Tan", Pn: "+60444"},
		listed: Listed{Name: "Bob", Number: "+60444"},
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
					if err := s.Write(t.Context(), writingPeople(person)); err != nil {
						t.Fatal(err)
					}
				}
				listed := tc.listed
				listed.ID = "contact"
				snapshot, err := next(observeListed(t.Context(), s, 50, listed))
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

// The picker lists the people the connector named, by name whatever its case, up to its limit (none for a limit of 0); a person the
// connector did not name, one of another network's, and one with neither name nor number are not listed.
func TestThePickerListsTheConnectorsContactsByNameToItsLimit(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := coreSQLite.Open(t)
		if err := s.Write(t.Context(), writingPeople(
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
			snapshot, err := next(observeContacts(t.Context(), s, limit, listed...))
			if got := contactNames(snapshot.GetRows()); err != nil || !snapshot.GetSnapshot() ||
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
		if err := s.Write(t.Context(), writingPeople(
			coredb.SetPersonParams{Network: testNetwork, ID: "contact", Name: "Bobby"},
			coredb.SetPersonParams{Network: testNetwork, ID: "other", Name: "Other"},
		)); err != nil {
			t.Fatal(err)
		}
		updates := observeContacts(t.Context(), s, 50, "contact")
		snapshot, err := next(updates)
		if err != nil || len(snapshot.GetRows()) != 1 {
			t.Fatalf("got the snapshot %v (%v), want one row", snapshot, err)
		}
		if err := s.Write(t.Context(), writingPeople(
			coredb.SetPersonParams{Network: testNetwork, ID: "other", Name: "Others"})); err != nil {
			t.Fatal(err)
		}
		if update, err := next(updates); !errors.Is(err, errNoUpdate) {
			t.Errorf("got %v (%v) for another person's rename, want nothing", update, err)
		}
		if err := s.Write(t.Context(), writingPeople(
			coredb.SetPersonParams{Network: testNetwork, ID: "contact", Name: "Robert Tan"})); err != nil {
			t.Fatal(err)
		}
		update, err := next(updates)
		if got := describeNamed(update.GetSnapshot(), keys(update.GetRows()), update.GetChanges(), func(k string) string { return k }); err != nil || got != "update contact" || len(update.GetRows()) != 1 ||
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
		snapshot, err := next(observeListed(t.Context(), s, 50, Listed{ID: "amy", Name: "Amy"},
			Listed{ID: "bob", Name: "Bob"}, Listed{ID: "amy", Name: "Amy Lim"}))
		if got := keys(snapshot.GetRows()); err != nil || !slices.Equal(got, []string{"amy", "bob"}) ||
			snapshot.GetRows()[0].Name != "Amy" {
			t.Errorf("got the snapshot %v (%v), want amy, named Amy, then bob", snapshot.GetRows(), err)
		}
	})
}
