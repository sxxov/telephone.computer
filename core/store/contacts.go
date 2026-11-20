package store

import (
	"context"
	"encoding/json"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// contactsLimit is how many contacts the picker holds when its request names no limit; a contact past it is not
// listed. It is as many as inboxLimit, the list the picker opens over.
const contactsLimit = inboxLimit

// ObserveContacts streams the people of the network whose ids are given, as ContactService.ObserveContacts does: a
// snapshot of up to limit of them (contactsLimit when limit is 0) by name, then keyed changes as their rows change, a
// rename or a new picture among them. The ids are the contacts the login's connector listed; each is a person row
// bridgev2 writes through this store's Matrix side, so a contact is named by the one name rule (CH-2), and one with no
// name or number yet is not listed, since the picker has nothing to draw for them.
func (s *Store) ObserveContacts(ctx context.Context, network string, ids []string, limit uint32,
	send func(*corev1.ObserveContactsResponse) error) error {
	encoded, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	if limit == 0 {
		limit = contactsLimit
	}
	params := coredb.ContactsParams{Network: network, Ids: string(encoded), Limit: int64(limit)}
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, _ time.Time) ([]*corev1.ContactRow,
		time.Time, error) {
		people, err := q.Contacts(ctx, params)
		if err != nil {
			return nil, time.Time{}, err
		}
		rows := make([]*corev1.ContactRow, len(people))
		for i, person := range people {
			rows[i] = contactRow(person)
		}
		return rows, time.Time{}, nil
	}, corev1.NewObserveContactsResponse, send)
}

// contactRow is a person as the picker draws them: their one name and its initials, as inboxRow draws a chat's
// title, and their number beneath it, unless the number is the name. The key is their id on the network, bridgev2's
// ghost id, which StartChat hands back to bridgev2.
func contactRow(person coredb.ContactsRow) *corev1.ContactRow {
	row := &corev1.ContactRow{Key: person.ID, Name: person.DisplayName,
		Initials: initials(person.DisplayName), Avatar: person.Avatar}
	if person.Name != "" {
		row.Detail = person.Pn
	}
	return row
}
