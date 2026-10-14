package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

// Profile is what the device knows of one source user, with WhatsApp's
// names kept apart (C122). Name is the name the user saved for the contact
// on WhatsApp, or the network's name for the person elsewhere; BusinessName
// and PushName (the name the person set) come from WhatsApp only. Phone is
// their number, formatted readably, and nil when the source hides it.
type Profile struct {
	UserID       string
	Name         *string
	BusinessName *string
	PushName     *string
	Phone        *string
	Avatar       *string
}

// GetProfiles returns the known profiles among refs, in the order first
// requested. Unknown refs are omitted.
func GetProfiles(ctx context.Context, db *sql.DB, network string, refs []string) ([]Profile, error) {
	if len(refs) == 0 {
		return nil, ErrInvalidQuery
	}
	unique := make([]string, 0, len(refs))
	seen := make(map[string]bool, len(refs))
	for _, ref := range refs {
		if !seen[ref] {
			seen[ref] = true
			unique = append(unique, ref)
		}
	}
	var found map[string]Profile
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		var err error
		found, err = readProfiles(ctx, txn, network, unique)
		return err
	})
	if err != nil {
		return nil, err
	}
	profiles := make([]Profile, 0, len(found))
	for _, ref := range unique {
		if profile, ok := found[ref]; ok {
			profiles = append(profiles, profile)
		}
	}
	return profiles, nil
}

// readProfiles reads the profiles of distinct, non-empty ids by id: the
// bridge's ghost rows, and for WhatsApp the names whatsmeow keeps
// (readWhatsAppPeople). Elsewhere the name, and everywhere the avatar, is
// the local profile's once the bridge has published one: bridgev2 writes
// it, and the local adapter hints the chats it titles, before it saves the
// ghost row, so a read that the hint prompts sees the new name or avatar.
func readProfiles(ctx context.Context, txn *sql.Tx, network string, ids []string) (map[string]Profile, error) {
	args := make([]any, 0, 2*len(ids)+1)
	for _, ref := range ids {
		args = append(args, ref, string(localmatrix.GhostMXID(networkid.UserID(ref))))
	}
	args = append(args, localmatrix.BridgeID(network))
	rows, err := txn.QueryContext(ctx, `WITH ref(id, mxid) AS (VALUES (?, ?)`+strings.Repeat(", (?, ?)", len(ids)-1)+`)
		SELECT g.id, CASE WHEN p.user_id IS NULL THEN g.name ELSE p.display_name END,
			CASE WHEN p.user_id IS NULL THEN g.avatar_mxc ELSE p.avatar_uri END,
			COALESCE((SELECT substr(i.value, 5) FROM json_each(g.identifiers) AS i
				WHERE i.type = 'text' AND i.value LIKE 'tel:%' ORDER BY i.key LIMIT 1), '')
		FROM ref JOIN ghost AS g ON g.bridge_id = ? AND g.id = ref.id
		LEFT JOIN local_profile AS p ON p.user_id = ref.mxid`, args...)
	if err != nil {
		return nil, fmt.Errorf("read source profiles: %w", err)
	}
	found := make(map[string]Profile, len(ids))
	phones := make(map[string]string, len(ids))
	for rows.Next() {
		var profile Profile
		var name, avatar, phone string
		if err := rows.Scan(&profile.UserID, &name, &avatar, &phone); err != nil {
			return nil, errors.Join(fmt.Errorf("scan source profile: %w", err), rows.Close())
		}
		profile.Name, profile.Avatar, phones[profile.UserID] = nullable(name), nullable(avatar), phone
		found[profile.UserID] = profile
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read source profiles: %w", err)
	}
	if network == "whatsapp" && len(found) > 0 {
		if err := nameWhatsAppPeople(ctx, txn, found, phones); err != nil {
			return nil, err
		}
	}
	for id, profile := range found {
		profile.Phone = nullable(FormatPhone(phones[id]))
		found[id] = profile
	}
	return found, nil
}

// nameWhatsAppPeople replaces the bridge's one name for each WhatsApp ghost
// with the names whatsmeow keeps apart, when this device has whatsmeow's
// store; a number whatsmeow knows wins over a tel: identifier.
func nameWhatsAppPeople(ctx context.Context, txn *sql.Tx, found map[string]Profile, phones map[string]string) error {
	ids := make([]string, 0, len(found))
	for id := range found {
		ids = append(ids, id)
	}
	people, stored, err := readWhatsAppPeople(ctx, txn, ids)
	if err != nil || !stored {
		return err
	}
	for id, profile := range found {
		person := people[id]
		profile.Name, profile.BusinessName, profile.PushName = nullable(person.saved), nullable(person.business), nullable(person.push)
		if person.phone != "" {
			phones[id] = person.phone
		}
		found[id] = profile
	}
	return nil
}
