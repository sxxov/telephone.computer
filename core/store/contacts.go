package store

import (
	"context"
	"encoding/json"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// ListedContact is a contact as an account's connector listed them, through bridgev2's provisioning: their network id
// (the ghost's) and what the connector knows of them, which it composes as it names a ghost (CH-2).
type ListedContact struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Number string `json:"pn"`
	Avatar string `json:"avatar"`
}

// ObserveContacts streams the contacts an account's connector listed on the network, as ContactService.ObserveContacts
// does: a snapshot of up to limit of them by name, then keyed changes as their person rows change, a rename or a new
// picture among them. A contact is drawn from their person row, which bridgev2 writes through this store's Matrix side
// and which follows them, where it has what the listing has; else from the listing, so a contact the phone has never
// chatted with is listed too. One with neither name nor number is not, since the picker has nothing to draw for them.
func (s *Store) ObserveContacts(ctx context.Context, network string, contacts []ListedContact, limit uint32,
	send func(*corev1.ObserveContactsResponse) error) error {
	encoded, err := json.Marshal(contacts)
	if err != nil {
		return err
	}
	params := coredb.ListContactsParams{Network: network, Contacts: string(encoded), Limit: int64(limit)}
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, _ time.Time) ([]*corev1.ContactRow,
		time.Time, error) {
		people, err := q.ListContacts(ctx, params)
		if err != nil {
			return nil, time.Time{}, err
		}
		rows := make([]*corev1.ContactRow, len(people))
		for i, person := range people {
			rows[i] = buildContactRow(person)
		}
		return rows, time.Time{}, nil
	}, corev1.NewObserveContactsResponse, send)
}

// buildContactRow returns a contact as the picker draws them: their one name and its initials, as buildInboxRow draws a
// chat's title, and their number beneath it, unless the number is the name. The key is their id on the network,
// bridgev2's ghost id, which StartChat hands back to bridgev2.
func buildContactRow(person coredb.ListContactsRow) *corev1.ContactRow {
	row := &corev1.ContactRow{Key: person.ID, Name: person.DisplayName,
		Initials: deriveInitials(person.DisplayName), Avatar: person.Avatar}
	if person.Name != "" {
		row.Detail = person.Pn
	}
	return row
}
