package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"telephone.computer/connector-runtime/localmatrix"
)

// Profile is the bridge's profile for one source user. Phone is the first
// tel: identifier the source gave, without the scheme.
type Profile struct {
	UserID      string
	DisplayName *string
	Phone       *string
	Avatar      *string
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
	args := make([]any, 0, len(unique)+1)
	args = append(args, localmatrix.BridgeID(network))
	for _, ref := range unique {
		args = append(args, ref)
	}
	found := make(map[string]Profile, len(unique))
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		rows, err := txn.QueryContext(ctx, `SELECT g.id, g.name, g.avatar_mxc,
			COALESCE((SELECT substr(i.value, 5) FROM json_each(g.identifiers) AS i
				WHERE i.type = 'text' AND i.value LIKE 'tel:%' ORDER BY i.key LIMIT 1), '')
			FROM ghost AS g WHERE g.bridge_id = ? AND g.id IN (?`+
			strings.Repeat(", ?", len(unique)-1)+`)`, args...)
		if err != nil {
			return fmt.Errorf("read source profiles: %w", err)
		}
		for rows.Next() {
			var profile Profile
			var name, avatar, phone string
			if err := rows.Scan(&profile.UserID, &name, &avatar, &phone); err != nil {
				return errors.Join(fmt.Errorf("scan source profile: %w", err), rows.Close())
			}
			profile.DisplayName, profile.Phone, profile.Avatar = nullable(name), nullable(phone), nullable(avatar)
			found[profile.UserID] = profile
		}
		return errors.Join(rows.Err(), rows.Close())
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
