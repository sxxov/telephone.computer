package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"telephone.computer/connector-runtime/localmatrix"
)

// The checklist's table (upgrade 25): one row per fact, read whole by the
// reconciler and by the app's reads, written one row at a time and only when
// a fact changed.

const factColumns = `fact, state, COALESCE(code, ''), since, progressed_at, attempts, next_attempt_at, step, counts`

// readFactRows reads every row the checklist holds.
func readFactRows(ctx context.Context, db localmatrix.Queryer) (map[FactID]factRow, error) {
	rows, err := db.QueryContext(ctx, `SELECT `+factColumns+` FROM sync_setup_fact`)
	if err != nil {
		return nil, fmt.Errorf("read setup facts: %w", err)
	}
	found := map[FactID]factRow{}
	for rows.Next() {
		var row factRow
		var counts string
		if err := rows.Scan(&row.ID, &row.State, &row.Code, &row.Since, &row.ProgressedAt, &row.Attempts,
			&row.NextAttemptAt, &row.Step, &counts); err != nil {
			return nil, errors.Join(fmt.Errorf("scan setup fact: %w", err), rows.Close())
		}
		var stored []struct {
			Name  string `json:"name"`
			Value int64  `json:"value"`
		}
		if err := json.Unmarshal([]byte(counts), &stored); err != nil {
			return nil, errors.Join(fmt.Errorf("decode setup fact counts: %w", err), rows.Close())
		}
		row.Counts = make([]Count, len(stored))
		for index, count := range stored {
			row.Counts[index] = Count{Name: count.Name, Value: count.Value}
		}
		found[row.ID] = row
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read setup facts: %w", err)
	}
	return found, nil
}

// putFactRow writes one fact's row.
func putFactRow(ctx context.Context, db *sql.DB, row factRow) error {
	stored := make([]map[string]any, len(row.Counts))
	for index, count := range row.Counts {
		stored[index] = map[string]any{"name": count.Name, "value": count.Value}
	}
	counts, err := json.Marshal(stored)
	if err != nil {
		return fmt.Errorf("encode setup fact counts: %w", err)
	}
	var code any
	if row.Code != "" {
		code = row.Code
	}
	_, err = db.ExecContext(ctx, `INSERT INTO sync_setup_fact
		(fact, state, code, since, progressed_at, attempts, next_attempt_at, step, counts)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (fact) DO UPDATE SET state = excluded.state, code = excluded.code, since = excluded.since,
			progressed_at = excluded.progressed_at, attempts = excluded.attempts,
			next_attempt_at = excluded.next_attempt_at, step = excluded.step, counts = excluded.counts`,
		string(row.ID), string(row.State), code, row.Since, row.ProgressedAt, row.Attempts, row.NextAttemptAt,
		row.Step, string(counts))
	if err != nil {
		return fmt.Errorf("write setup fact: %w", err)
	}
	return nil
}
