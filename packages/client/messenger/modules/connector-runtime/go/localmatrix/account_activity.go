package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ReadAccountLastDataAt is the newest time the store heard from an account's
// source: the first local observation of its newest event, else the time the
// account was first paired, else the zero time. It stands for "last data"
// across restarts (platform policy upkeep, C130); the runtime adds what it
// hears while it runs. The newest event is found through the account's
// sequence index, so the read does not scan the account's history.
func ReadAccountLastDataAt(ctx context.Context, queryer Queryer, network, accountID string) (time.Time, error) {
	var observed sql.NullString
	// The runtime's own copy of a WhatsApp send of this phone is no data from the source.
	err := queryer.QueryRowContext(ctx, `SELECT observed_at FROM local_event
		WHERE network=?1 AND account_id=?2 AND observed_at IS NOT NULL
			AND event_id NOT IN (SELECT echo_event_id FROM local_send_outbox
				WHERE network='whatsapp' AND account_id=?2 AND echo_event_id IS NOT NULL)
		ORDER BY sequence DESC LIMIT 1`, network, accountID).Scan(&observed)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, fmt.Errorf("read newest account event time: %w", err)
	}
	var linked sql.NullString
	err = queryer.QueryRowContext(ctx, `SELECT recorded_at FROM local_account_lineage
		WHERE network=? AND account_id=?`, network, accountID).Scan(&linked)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, fmt.Errorf("read account link time: %w", err)
	}
	var newest time.Time
	for _, value := range []sql.NullString{observed, linked} {
		if !value.Valid {
			continue
		}
		// A time that does not parse is no evidence of data.
		if parsed, err := time.Parse(time.RFC3339Nano, value.String); err == nil && parsed.After(newest) {
			newest = parsed
		}
	}
	return newest, nil
}
