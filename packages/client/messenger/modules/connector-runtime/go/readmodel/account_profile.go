package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"telephone.computer/connector-runtime/localmatrix"
)

// AccountProfile is how Settings names a linked account (M13). Each field is
// nil when the source has not told the device; Phone is set for WhatsApp only
// and Handle for Instagram only.
type AccountProfile struct {
	Phone  *string
	Handle *string
	Name   *string
}

// instagramIdentifier starts the ghost identifier that carries an Instagram
// username ("instagram:aisha.rahman").
const instagramIdentifier = "instagram:"

// ReadAccountProfile reads what the bridge saved of one login: its remote
// profile, which the source's connector fills in at login and when it learns
// more, and for an Instagram handle the login's own ghost when the profile
// has no username. A WhatsApp login's id is its phone number, so the number is
// known even before the profile is.
func ReadAccountProfile(ctx context.Context, db *sql.DB, network, accountID string) (AccountProfile, error) {
	if accountID == "" {
		return AccountProfile{}, ErrInvalidQuery
	}
	var profile AccountProfile
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		var remoteName, phone, username, name, identifier string
		err := txn.QueryRowContext(ctx, `SELECT l.remote_name,
				COALESCE(json_extract(l.remote_profile, '$.phone'), ''),
				COALESCE(json_extract(l.remote_profile, '$.username'), ''),
				COALESCE(json_extract(l.remote_profile, '$.name'), ''),
				COALESCE((SELECT substr(i.value, ?) FROM ghost AS g, json_each(g.identifiers) AS i
					WHERE g.bridge_id = l.bridge_id AND g.id = l.id AND i.type = 'text' AND i.value LIKE ?
					ORDER BY i.key LIMIT 1), '')
			FROM user_login AS l WHERE l.bridge_id = ? AND l.id = ?`,
			len(instagramIdentifier)+1, instagramIdentifier+"%", localmatrix.BridgeID(network), accountID,
		).Scan(&remoteName, &phone, &username, &name, &identifier)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("read account profile: %w", err)
		}
		profile = describeAccount(network, accountID, accountRow{remoteName, phone, username, name, identifier})
		return nil
	})
	return profile, err
}

type accountRow struct{ remoteName, phone, username, name, identifier string }

// describeAccount picks the fields a network shows. Messenger's login name
// is its person's name; Instagram's is their full name, the handle being the
// profile's username or the identifier the bridge gave the login's ghost.
func describeAccount(network, accountID string, row accountRow) AccountProfile {
	name := strings.TrimSpace(row.name)
	if name == "" && network != "whatsapp" {
		name = strings.TrimSpace(row.remoteName)
	}
	profile := AccountProfile{Name: nullable(name)}
	switch network {
	case "whatsapp":
		number := strings.TrimSpace(row.phone)
		if number == "" {
			number = "+" + accountID
		}
		profile.Phone = nullable(FormatPhone(number))
	case "instagram":
		handle := strings.TrimPrefix(strings.TrimSpace(row.username), "@")
		if handle == "" {
			handle = strings.TrimSpace(row.identifier)
		}
		profile.Handle = nullable(handle)
	}
	return profile
}
