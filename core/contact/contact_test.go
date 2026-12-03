package contact

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// addressBook is an account's connector that lists its contacts and searches them by name, as mautrix-whatsapp's does
// from its store, with bridgev2's ghost of each.
type addressBook struct {
	bridgev2.NetworkAPI
	br    *bridgev2.Bridge
	names map[networkid.UserID]string
}

func (a *addressBook) IsLoggedIn() bool { return true }

// Disconnect has nothing to end: the book has no connection.
func (a *addressBook) Disconnect() {}

func (a *addressBook) GetContactList(ctx context.Context) ([]*bridgev2.ResolveIdentifierResponse, error) {
	return a.SearchUsers(ctx, "")
}

func (a *addressBook) SearchUsers(ctx context.Context, query string) ([]*bridgev2.ResolveIdentifierResponse, error) {
	var found []*bridgev2.ResolveIdentifierResponse
	for user, name := range a.names {
		if !strings.Contains(strings.ToLower(name), query) {
			continue
		}
		ghost, err := a.br.GetGhostByID(ctx, user)
		if err != nil {
			return nil, err
		}
		found = append(found, &bridgev2.ResolveIdentifierResponse{Ghost: ghost, UserID: user,
			UserInfo: &bridgev2.UserInfo{Name: &name, Identifiers: []string{"tel:+60" + string(user)}}})
	}
	return found, nil
}

func (a *addressBook) ResolveIdentifier(context.Context, string, bool) (*bridgev2.ResolveIdentifierResponse, error) {
	return nil, errors.ErrUnsupported
}

// The picker lists the contacts the account's connector lists through bridgev2's provisioning, people the phone has
// never chatted with among them, each named as the connector names them, with their letters, and the list writes no
// row for them; a query lists what the connector's search finds. A key that names no account lists nobody, and before
// Start the picker fails as the store's load does.
func TestThePickerListsAnAccountsContactsAsItsConnectorNamesThem(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		errNotStarted := errors.New("not started")
		unstarted := New(func() (*store.Store, error) { return nil, errNotStarted },
			func() (*bridgev2.Bridge, error) { return nil, errNotStarted })
		request := &corev1.ObserveContactsRequest{}
		if err := unstarted.ObserveContacts(t.Context(), request, nil); !errors.Is(err, errNotStarted) {
			t.Fatalf("ObserveContacts before Start: %v, want the load's error", err)
		}
		s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "core.sqlite"))
		if err != nil {
			t.Fatal(err)
		}
		defer func() {
			if err := s.Close(); err != nil {
				t.Error(err)
			}
		}()
		book := &addressBook{names: map[networkid.UserID]string{"111": "Aisyah Rahman", "222": "Bobby"}}
		testnet := &network.Connector{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return book }}
		logger := logging.New(io.Discard)
		built, err := bridge.Build(templates.Empty.Open(t), bridge.New(s, t.TempDir(), logger), testnet,
			bridge.BuildConfig(), logger)
		if err != nil {
			t.Fatal(err)
		}
		br, err := network.Start(t.Context(), built, bridge.Stop, "@user:example.com", database.UserLogin{ID: "account"})
		if err != nil {
			t.Fatal(err)
		}
		defer br.Stop()
		book.br = br.Bridge
		c := New(func() (*store.Store, error) { return s, nil }, func() (*bridgev2.Bridge, error) { return br.Bridge, nil })
		for name, tc := range map[string]struct {
			account, query          string
			names, initials, detail []string
		}{
			"the contact list": {account: canon.FormatAccountKey("testnet", "account"),
				names: []string{"Aisyah Rahman", "Bobby"}, initials: []string{"AR", "B"},
				detail: []string{"+60111", "+60222"}},
			"a search": {account: canon.FormatAccountKey("testnet", "account"), query: "bob",
				names: []string{"Bobby"}, initials: []string{"B"}, detail: []string{"+60222"}},
			"another account": {account: canon.FormatAccountKey("testnet", "other")},
		} {
			ctx, cancel := context.WithCancel(t.Context())
			var rows []*corev1.ContactRow
			request := &corev1.ObserveContactsRequest{AccountKey: tc.account, Query: tc.query, Limit: 50}
			err := c.ObserveContacts(ctx, request, func(response *corev1.ObserveContactsResponse) error {
				rows = response.GetRows()
				cancel()
				return nil
			})
			var names, initials, detail []string
			for _, row := range rows {
				names, initials, detail = append(names, row.Name), append(initials, row.Initials),
					append(detail, row.Detail)
			}
			if !errors.Is(err, context.Canceled) || !slices.Equal(names, tc.names) ||
				!slices.Equal(initials, tc.initials) || !slices.Equal(detail, tc.detail) {
				t.Errorf("%s: got %v, %v and %v (%v), want %v, %v and %v", name, names, initials, detail, err,
					tc.names, tc.initials, tc.detail)
			}
		}
		// The list updates no ghost, so Aisyah, whom only the list names, has no person row: she is drawn from it.
		var aisyah error
		if err := s.Read(t.Context(), func(q *coredb.Queries) error {
			_, aisyah = q.ReadPerson(t.Context(), coredb.ReadPersonParams{Network: "testnet", ID: "111"})
			return nil
		}); err != nil || !errors.Is(aisyah, sql.ErrNoRows) {
			t.Errorf("the listed contact's person row: %v (%v), want none", aisyah, err)
		}
	})
}
