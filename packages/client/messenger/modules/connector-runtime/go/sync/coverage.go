package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"telephone.computer/connector-runtime/localmatrix"
)

// Import coverage (M10, history-import.md): how much of the history the
// phone found, fetched, finished, gave up on and could not supply, kept
// apart because an exhausted source is not proof that its whole history was
// there. It sums the history runs in the durable queue, so it reads the same
// with the service running or stopped.

// Coverage is the message counts of one connection's history imports. What
// none of the last four count is still to be processed.
type Coverage struct {
	// Discovered and Fetched are what the planner found in the local
	// history, as each run reported them to the API.
	Discovered, Fetched int64
	// Processed counts messages whose windows were committed, plus those
	// the owner's tenant already held.
	Processed int64
	// Failed counts messages of windows whose job failed for good, and of
	// the windows of runs that ran out of attempts.
	Failed int64
	// Unavailable counts messages of windows the phone could no longer
	// supply as planned.
	Unavailable int64
}

// settle counts one job's messages by how the job ended. unavailable is the
// messages of its windows the phone answered window_unavailable.
func (p *historyPayload) settle(job historyJob, failed bool, unavailable int64) {
	var messages int64
	for index := job.FromWindow; index <= job.ThroughWindow && index < int64(len(p.Windows)); index++ {
		messages += p.Windows[index].MessageCount
	}
	unavailable = min(max(unavailable, 0), messages)
	p.Unavailable += unavailable
	if failed {
		p.Failed += messages - unavailable
	} else {
		p.Processed += messages - unavailable
	}
}

// windowMessages is the messages in the run's windows.
func (p historyPayload) windowMessages() int64 {
	var messages int64
	for _, window := range p.Windows {
		messages += window.MessageCount
	}
	return messages
}

// ReadCoverage sums the history runs of the queue in db.
func ReadCoverage(ctx context.Context, db localmatrix.Queryer) (Coverage, error) {
	var coverage Coverage
	err := db.QueryRowContext(ctx, `SELECT
		COALESCE(SUM(json_extract(payload, '$.discovered')), 0),
		COALESCE(SUM(json_extract(payload, '$.fetched')), 0),
		COALESCE(SUM(COALESCE(json_extract(payload, '$.committed'), 0) + COALESCE(json_extract(payload, '$.processed'), 0)), 0),
		COALESCE(SUM(COALESCE(json_extract(payload, '$.failed'), 0)), 0),
		COALESCE(SUM(COALESCE(json_extract(payload, '$.unavailable'), 0)), 0)
		FROM sync_queue WHERE kind = 'history_run'`).Scan(
		&coverage.Discovered, &coverage.Fetched, &coverage.Processed, &coverage.Failed, &coverage.Unavailable)
	if err != nil {
		return Coverage{}, fmt.Errorf("sum history run coverage: %w", err)
	}
	// A run that gave up leaves its unsettled windows failed.
	rows, err := db.QueryContext(ctx, `SELECT payload FROM sync_queue WHERE kind = 'history_run' AND state = 'failed'`)
	if err != nil {
		return Coverage{}, fmt.Errorf("list failed history runs: %w", err)
	}
	for rows.Next() {
		var encoded string
		if err := rows.Scan(&encoded); err != nil {
			_ = rows.Close()
			return Coverage{}, fmt.Errorf("read failed history run: %w", err)
		}
		var run historyPayload
		if err := json.Unmarshal([]byte(encoded), &run); err != nil {
			_ = rows.Close()
			return Coverage{}, fmt.Errorf("decode failed history run: %w", err)
		}
		coverage.Failed += max(run.windowMessages()-run.Processed-run.Failed-run.Unavailable, 0)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return Coverage{}, fmt.Errorf("list failed history runs: %w", err)
	}
	return coverage, nil
}
