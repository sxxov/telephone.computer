package core

import (
	"context"
	"errors"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/chatkey"
)

// errNotListed ends ObserveContacts when the login's connector fails to list its contacts. The connector's own error
// is dropped, since it may name a contact (mautrix-whatsapp's names a phone number), and an error reaches the app.
var errNotListed = errors.New("observe contacts: the network did not list the contacts")

// ObserveContacts sends the contacts of the login req names that match its query, as the contact picker lists them,
// then their keyed changes as their names and pictures change, until ctx ends. The login's connector lists them once,
// as the picker opens (RFC 5.5): its contact list for no query (bridgev2's ContactListingNetworkAPI), else its search
// (UserSearchingNetworkAPI). Each contact's ghost takes what the connector knows of them, as bridgev2's provisioning
// does for a search (Ghost.UpdateInfo, which writes nothing when nothing changed), so the Matrix side writes their
// person row, and the picker reads those rows. A key that names no login, or a connector without the listing the
// query needs, lists nobody.
func (c *Core) ObserveContacts(ctx context.Context, req *corev1.ObserveContactsRequest,
	send func(*corev1.ObserveContactsResponse) error,
) error {
	s := c.store.Load()
	if s == nil {
		return ErrNotStarted
	}
	var network string
	var ids []string
	if ul := c.account(req.GetAccountKey()); ul != nil {
		contacts, err := listContacts(ctx, ul, req.GetQuery())
		if err != nil {
			return errors.Join(errNotListed, ctx.Err())
		}
		network = ul.Bridge.Network.GetName().NetworkID
		for _, contact := range contacts {
			if contact.Ghost != nil && contact.UserInfo != nil {
				contact.Ghost.UpdateInfo(ctx, contact.UserInfo)
			}
			ids = append(ids, string(contact.UserID))
		}
	}
	return s.ObserveContacts(ctx, network, ids, req.GetLimit(), send)
}

// listContacts is what the login's connector lists for the query: its contact list for none, else its search, and
// nobody when it lists neither.
func listContacts(ctx context.Context, ul *bridgev2.UserLogin, query string) ([]*bridgev2.ResolveIdentifierResponse,
	error,
) {
	if query == "" {
		if api, ok := ul.Client.(bridgev2.ContactListingNetworkAPI); ok {
			return api.GetContactList(ctx)
		}
		return nil, nil
	}
	if api, ok := ul.Client.(bridgev2.UserSearchingNetworkAPI); ok {
		return api.SearchUsers(ctx, query)
	}
	return nil, nil
}

// account is the login the account key names (chatkey.AccountKey), or nil for none.
func (c *Core) account(accountKey string) *bridgev2.UserLogin {
	if c.bridge == nil {
		return nil
	}
	network := c.bridge.Network.GetName().NetworkID
	for _, ul := range c.bridge.GetAllCachedUserLogins() {
		if chatkey.AccountKey(network, string(ul.ID)) == accountKey {
			return ul
		}
	}
	return nil
}
