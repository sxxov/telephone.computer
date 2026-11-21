package core

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"slices"
	"strings"
	"testing"
	"testing/synctest"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/bridge/bridgetest"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/chatkey"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sqlitetest"
)

// addressBook is a login's connector that lists its contacts and searches them by name, as mautrix-whatsapp's does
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

// The picker lists the contacts the login's connector lists through bridgev2's provisioning, people the phone has
// never chatted with among them, each named as the connector names them, with their letters, and the list writes no
// row for them; a query lists what the connector's search finds. A key that
// names no login lists nobody.
func TestThePickerListsALoginsContactsAsItsConnectorNamesThem(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		c := New(nil, nil, nil)
		request := &corev1.ObserveContactsRequest{}
		if err := c.ObserveContacts(t.Context(), request, nil); !errors.Is(err, ErrNotStarted) {
			t.Fatalf("ObserveContacts before Start: %v, want ErrNotStarted", err)
		}
		if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
		book := &addressBook{names: map[networkid.UserID]string{"111": "Aisyah Rahman", "222": "Bobby"}}
		network := &bridgetest.Network{ID: "testnet",
			Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return book }}
		logger := logging.New(io.Discard)
		built, err := bridge.Build(sqlitetest.Empty.Open(t), bridge.New(c.store.Load(), logger), network,
			&bridgeconfig.BridgeConfig{PhoneNumbersInProfile: true}, logger)
		if err != nil {
			t.Fatal(err)
		}
		br, err := bridgetest.Start(t.Context(), built, bridge.Stop, "@user:example.com", database.UserLogin{ID: "login"})
		if err != nil {
			t.Fatal(err)
		}
		defer br.Stop()
		book.br = br.Bridge
		c.bridge.Store(br.Bridge)
		for name, tc := range map[string]struct {
			account, query          string
			names, initials, detail []string
		}{
			"the contact list": {account: chatkey.AccountKey("testnet", "login"),
				names: []string{"Aisyah Rahman", "Bobby"}, initials: []string{"AR", "B"},
				detail: []string{"+60111", "+60222"}},
			"a search": {account: chatkey.AccountKey("testnet", "login"), query: "bob",
				names: []string{"Bobby"}, initials: []string{"B"}, detail: []string{"+60222"}},
			"another login": {account: chatkey.AccountKey("testnet", "other")},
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
		if err := c.store.Load().Read(t.Context(), func(q *coredb.Queries) error {
			_, aisyah = q.Person(t.Context(), coredb.PersonParams{Network: "testnet", ID: "111"})
			return nil
		}); err != nil || !errors.Is(aisyah, sql.ErrNoRows) {
			t.Errorf("the listed contact's person row: %v (%v), want none", aisyah, err)
		}
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
}
