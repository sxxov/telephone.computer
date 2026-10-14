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

// Profile is the bridge's profile for one source user. DisplayName is the
// name the bridge last published to the user's local profile, or the ghost
// row's name when it has published none. Phone is the first tel: identifier
// the source gave, without the scheme.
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

// readProfiles reads the profiles of distinct, non-empty ids by id. The name
// is the local profile's once the bridge has published one: bridgev2 writes
// it, and the local adapter hints the chats it titles, before it saves the
// ghost row, so a read that the hint prompts sees the new name.
func readProfiles(ctx context.Context, txn *sql.Tx, network string, ids []string) (map[string]Profile, error) {
	args := make([]any, 0, 2*len(ids)+1)
	for _, ref := range ids {
		args = append(args, ref, string(localmatrix.GhostMXID(networkid.UserID(ref))))
	}
	args = append(args, localmatrix.BridgeID(network))
	rows, err := txn.QueryContext(ctx, `WITH ref(id, mxid) AS (VALUES (?, ?)`+strings.Repeat(", (?, ?)", len(ids)-1)+`)
		SELECT g.id, CASE WHEN p.user_id IS NULL THEN g.name ELSE p.display_name END, g.avatar_mxc,
			COALESCE((SELECT substr(i.value, 5) FROM json_each(g.identifiers) AS i
				WHERE i.type = 'text' AND i.value LIKE 'tel:%' ORDER BY i.key LIMIT 1), '')
		FROM ref JOIN ghost AS g ON g.bridge_id = ? AND g.id = ref.id
		LEFT JOIN local_profile AS p ON p.user_id = ref.mxid`, args...)
	if err != nil {
		return nil, fmt.Errorf("read source profiles: %w", err)
	}
	found := make(map[string]Profile, len(ids))
	for rows.Next() {
		var profile Profile
		var name, avatar, phone string
		if err := rows.Scan(&profile.UserID, &name, &avatar, &phone); err != nil {
			return nil, errors.Join(fmt.Errorf("scan source profile: %w", err), rows.Close())
		}
		profile.DisplayName, profile.Phone, profile.Avatar = nullable(name), nullable(phone), nullable(avatar)
		found[profile.UserID] = profile
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read source profiles: %w", err)
	}
	return found, nil
}

// A source id longer than shortIDLength shows its first and last shortIDEnd
// characters only, as the app's sender labels do (senders.ts).
const (
	shortIDLength = 12
	shortIDEnd    = 4
)

// personLabel names a source user as the app's sender labels do: by the name
// the source gave, else their phone number, else a short form of their id.
func personLabel(userID string, profile Profile) string {
	if profile.DisplayName != nil && strings.TrimSpace(*profile.DisplayName) != "" {
		return strings.TrimSpace(*profile.DisplayName)
	}
	if profile.Phone != nil {
		return *profile.Phone
	}
	runes := []rune(userID)
	if len(runes) <= shortIDLength {
		return userID
	}
	return string(runes[:shortIDEnd]) + "…" + string(runes[len(runes)-shortIDEnd:])
}
