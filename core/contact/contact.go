// Package contact serves ContactService: the picker's contacts, listed by the login's connector through bridgev2's
// provisioning (RFC 5.5), so no network adds code for it. It reads what Start opened through the functions New is
// given, so it makes no lifecycle call.
package contact

import (
	"context"
	"errors"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/provisionutil"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
	"telephone.computer/shared/canon"
)

// errNotListed ends ObserveContacts when the login's connector fails to list its contacts, or lists none for a query
// it cannot search. The provisioning's own error is dropped, since it may name a contact (mautrix-whatsapp's names a
// phone number), and an error reaches the app.
var errNotListed = errors.New("observe contacts: the network did not list the contacts")

// Service is ContactService over what its reads return. Its methods are safe to call concurrently.
type Service struct {
	// UnimplementedContactService fails each method whose machinery is not built yet with errors.ErrUnsupported, so an
	// app sees the gap at once; each method gains its own definition here when its machinery lands.
	corev1.UnimplementedContactService
	// loadStore returns core.sqlite, or the lifecycle's ErrNotStarted before Start.
	loadStore func() (*store.Store, error)
	// loadBridge returns the network's bridge, or the lifecycle's ErrNotStarted while there is none.
	loadBridge func() (*bridgev2.Bridge, error)
}

// New makes the contact service, which reads through loadStore and loadBridge.
func New(loadStore func() (*store.Store, error), loadBridge func() (*bridgev2.Bridge, error)) *Service {
	return &Service{loadStore: loadStore, loadBridge: loadBridge}
}

// ObserveContacts sends the contacts of the login req names that match its query, as the contact picker lists them,
// then their keyed changes as their names and pictures change, until ctx ends. The login's connector lists them once,
// as the picker opens, through bridgev2's provisioning (RFC 5.5): its contact list for no query, else its search,
// which also updates each found contact's ghost, so the Matrix side writes their person row. The list updates no
// ghost, so the first open writes no row for an address book's people; each is drawn from the listing until a person
// row has them (Store.ObserveContacts). A key that names no login lists nobody.
func (s *Service) ObserveContacts(ctx context.Context, req *corev1.ObserveContactsRequest,
	send func(*corev1.ObserveContactsResponse) error,
) error {
	st, err := s.loadStore()
	if err != nil {
		return err
	}
	var network string
	var listed []store.ListedContact
	if ul := s.findAccountLogin(req.GetAccountKey()); ul != nil {
		contacts, err := listContacts(ctx, ul, req.GetQuery())
		if err != nil {
			return errors.Join(errNotListed, ctx.Err())
		}
		network = ul.Bridge.Network.GetName().NetworkID
		for _, contact := range contacts {
			listed = append(listed, store.ListedContact{ID: string(contact.ID), Name: contact.Name,
				Number: bridge.ReadNumberFromIDs(contact.Identifiers), Avatar: string(contact.AvatarURL)})
		}
	}
	return st.ObserveContacts(ctx, network, listed, req.GetLimit(), send)
}

// listContacts is what the login's connector lists for the query, through bridgev2's provisioning: its contact list
// for none, else its search.
func listContacts(ctx context.Context, ul *bridgev2.UserLogin, query string) ([]*provisionutil.RespResolveIdentifier,
	error,
) {
	if query == "" {
		resp, err := provisionutil.GetContactList(ctx, ul)
		if err != nil {
			return nil, err
		}
		return resp.Contacts, nil
	}
	resp, err := provisionutil.SearchUsers(ctx, ul, query)
	if err != nil {
		return nil, err
	}
	return resp.Results, nil
}

// findAccountLogin finds the login the account key names (canon.FormatAccountKey), or nil for none.
func (s *Service) findAccountLogin(accountKey string) *bridgev2.UserLogin {
	br, err := s.loadBridge()
	if err != nil {
		return nil
	}
	network := br.Network.GetName().NetworkID
	for _, ul := range br.GetAllCachedUserLogins() {
		if canon.FormatAccountKey(network, string(ul.ID)) == accountKey {
			return ul
		}
	}
	return nil
}
