package sync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"telephone.computer/connector-runtime/localmatrix"
)

// Import coverage (M10, history-import.md): how much of the messages the
// phone found, fetched, finished, gave up on and could not supply, kept
// apart because an exhausted source is not proof that its whole history was
// there. It sums the history runs and the live windows in the durable queue,
// so it reads the same with the service running or stopped. The planner
// sends a chat with a live window's worth of pending messages (at most
// LiveWindowMaxMessages) as a live window, not a history run, so a person
// whose chats are all small has no history run: every message the service
// plans counts once, by whichever of the two carries it.

// Coverage is the message counts of one connection's imports. What none of
// the last four count is still to be processed.
type Coverage struct {
	// Discovered and Fetched are what the planner found in the local
	// history, as each run reported them to the API, and the messages of
	// each live window it planned.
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

// unsettled is the messages of a run's windows that no job settled; when the
// run gave up they count as failed.
func (p historyPayload) unsettled() int64 {
	return max(p.windowMessages()-p.Processed-p.Failed-p.Unavailable, 0)
}

// A live window item counts its descriptor's messages: found and fetched
// when planned, processed once the item is done (its worker committed it, or
// the owner's tenant already held its messages), failed when it gave up. The
// messages another device held are left out of a window before it first
// streams, so they count neither found nor read.
const windowMessagesSQL = `COALESCE(json_extract(payload, '$.descriptor.messageCount'), 0)`

// coverageKinds are the queue kinds that carry planned messages.
const coverageKinds = `kind IN ('history_run', 'window')`

// coverageSums are the five counts of the history runs and live windows in a
// group of rows. A run's processed adds the messages the owner's tenant
// already held.
const coverageSums = `COALESCE(SUM(CASE kind WHEN 'window' THEN ` + windowMessagesSQL + ` ELSE json_extract(payload, '$.discovered') END), 0),
		COALESCE(SUM(CASE kind WHEN 'window' THEN ` + windowMessagesSQL + ` ELSE json_extract(payload, '$.fetched') END), 0),
		COALESCE(SUM(CASE kind WHEN 'window' THEN (CASE state WHEN 'done' THEN ` + windowMessagesSQL + ` ELSE 0 END)
			ELSE COALESCE(json_extract(payload, '$.committed'), 0) + COALESCE(json_extract(payload, '$.processed'), 0) END), 0),
		COALESCE(SUM(CASE kind WHEN 'window' THEN (CASE state WHEN 'failed' THEN ` + windowMessagesSQL + ` ELSE 0 END)
			ELSE COALESCE(json_extract(payload, '$.failed'), 0) END), 0),
		COALESCE(SUM(CASE kind WHEN 'window' THEN 0 ELSE COALESCE(json_extract(payload, '$.unavailable'), 0) END), 0)`

// ReadCoverage sums the history runs and live windows of the queue in db.
func ReadCoverage(ctx context.Context, db localmatrix.Queryer) (Coverage, error) {
	var coverage Coverage
	err := db.QueryRowContext(ctx, `SELECT `+coverageSums+`
		FROM sync_queue WHERE `+coverageKinds).Scan(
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
		coverage.Failed += run.unsettled()
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return Coverage{}, fmt.Errorf("list failed history runs: %w", err)
	}
	return coverage, nil
}

// ChatCoverage is one chat's coverage, under the chat key the device and the
// API derive alike (target §3).
type ChatCoverage struct {
	ChatKey string
	Coverage
}

// ChatCoveragePage is one page of the chats that have planned messages, in
// chat key order. Next is the cursor of the page after it, empty at the end.
type ChatCoveragePage struct {
	Chats []ChatCoverage
	Next  string
}

// ReadChatCoverage reads up to limit chats' coverage after the chat key
// after (empty for the first page). Over every page the counts add up to
// ReadCoverage's, and a page is one bounded read of at most coverageChatsMax
// chats' runs.
func ReadChatCoverage(ctx context.Context, db localmatrix.Queryer, after string, limit int) (ChatCoveragePage, error) {
	if limit < 1 || limit > coverageChatsMax {
		return ChatCoveragePage{}, fmt.Errorf("chat coverage page of %d chats: want 1 to %d", limit, coverageChatsMax)
	}
	// One chat more than the page says whether there is a next page.
	rows, err := db.QueryContext(ctx, `SELECT chat_key, `+coverageSums+`
		FROM sync_queue WHERE `+coverageKinds+` AND chat_key > ?
		GROUP BY chat_key ORDER BY chat_key LIMIT ?`, after, limit+1)
	if err != nil {
		return ChatCoveragePage{}, fmt.Errorf("sum chat coverage: %w", err)
	}
	var page ChatCoveragePage
	for rows.Next() {
		var chat ChatCoverage
		if err := rows.Scan(&chat.ChatKey, &chat.Discovered, &chat.Fetched, &chat.Processed, &chat.Failed, &chat.Unavailable); err != nil {
			_ = rows.Close()
			return ChatCoveragePage{}, fmt.Errorf("read chat coverage: %w", err)
		}
		page.Chats = append(page.Chats, chat)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return ChatCoveragePage{}, fmt.Errorf("sum chat coverage: %w", err)
	}
	if len(page.Chats) > limit {
		page.Chats = page.Chats[:limit]
		page.Next = page.Chats[limit-1].ChatKey
	}
	if len(page.Chats) == 0 {
		return page, nil
	}
	if err := addGivenUp(ctx, db, after, &page); err != nil {
		return ChatCoveragePage{}, err
	}
	return page, nil
}

// addGivenUp counts the unsettled windows of the page's runs that gave up as
// failed, as ReadCoverage does for the whole queue.
func addGivenUp(ctx context.Context, db localmatrix.Queryer, after string, page *ChatCoveragePage) error {
	last := page.Chats[len(page.Chats)-1].ChatKey
	rows, err := db.QueryContext(ctx, `SELECT chat_key, payload FROM sync_queue
		WHERE kind = 'history_run' AND state = 'failed' AND chat_key > ? AND chat_key <= ?`, after, last)
	if err != nil {
		return fmt.Errorf("list failed history runs: %w", err)
	}
	index := make(map[string]int, len(page.Chats))
	for position, chat := range page.Chats {
		index[chat.ChatKey] = position
	}
	for rows.Next() {
		var key, encoded string
		if err := rows.Scan(&key, &encoded); err != nil {
			_ = rows.Close()
			return fmt.Errorf("read failed history run: %w", err)
		}
		var run historyPayload
		if err := json.Unmarshal([]byte(encoded), &run); err != nil {
			_ = rows.Close()
			return fmt.Errorf("decode failed history run: %w", err)
		}
		// A run that began after the page's sums were read has no row in the page yet.
		if position, ok := index[key]; ok {
			page.Chats[position].Failed += run.unsettled()
		}
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return fmt.Errorf("list failed history runs: %w", err)
	}
	return nil
}
