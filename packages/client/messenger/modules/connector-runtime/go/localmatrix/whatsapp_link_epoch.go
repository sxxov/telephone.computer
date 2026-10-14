package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
	"unicode/utf8"
)

// ErrWhatsAppLinkEpoch reports a WhatsApp account without a recorded first
// pairing lineage for this local connection and owner.
var ErrWhatsAppLinkEpoch = errors.New("WhatsApp account has no recorded link epoch")

// boundedText is a nonempty, valid UTF-8 value of at most bound bytes with no NUL.
func boundedText(value string, bound int) bool {
	return value != "" && len(value) <= bound && utf8.ValidString(value) && !strings.ContainsRune(value, '\x00')
}

// lowerHex reports a lowercase hexadecimal value of exactly size characters.
func lowerHex(value string, size int) bool {
	return len(value) == size && strings.Trim(value, "0123456789abcdef") == ""
}

// canonicalInstant reports a UTC RFC 3339 instant exactly as the store writes it.
func canonicalInstant(value string) bool {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	return err == nil && !parsed.IsZero() && parsed.UTC().Format(time.RFC3339Nano) == value
}

// ReadWhatsAppLinkEpoch reads the account's first-pairing lineage epoch inside
// the caller's transaction, so the caller's later writes see the same login
// custody and lineage.
func (store *Store) ReadWhatsAppLinkEpoch(ctx context.Context, txn *sql.Tx, accountID string) (string, error) {
	if !boundedText(accountID, 256) {
		return "", ErrWhatsAppLinkEpoch
	}
	var epoch sql.NullString
	err := txn.QueryRowContext(ctx, `SELECT CASE WHEN length(CAST(lineage.epoch AS BLOB))=48 THEN lineage.epoch END
   FROM local_account_lineage AS lineage INNER JOIN user_login AS login
   ON login.bridge_id=lineage.bridge_id AND login.user_mxid=lineage.owner_id AND login.id=lineage.account_id
   WHERE lineage.network='whatsapp' AND lineage.account_id=? AND lineage.bridge_id='`+WhatsAppBridgeID+`'
   AND lineage.owner_id=? AND lineage.connection_id=?`, accountID, OwnerID, store.connectionID).Scan(&epoch)
	if err != nil || !epoch.Valid || !lowerHex(epoch.String, 48) {
		return "", ErrWhatsAppLinkEpoch
	}
	return epoch.String, nil
}
