package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"telephone.computer/connector-runtime/searchtext"
)

// searchIndexBatchRows bounds one backfill transaction, so the writer is never
// held for long while a large history is indexed.
const searchIndexBatchRows = 100

// messagePart names one message part: its original row and its edits.
type messagePart struct {
	network, accountID, portalID, receiverID, messageID, partID string
}

type partRow struct {
	sequence int64
	original bool
	text     string
}

// partRowsSQL reads one part's rows by the part's key. It orders by
// +sequence so that SQLite, which has no statistics on a device, does not
// walk the whole chat through the chat index to return them in order.
const partRowsSQL = `SELECT sequence, revision_id IN ('', '0'), text FROM local_event
	WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? AND part_id=?
	ORDER BY +sequence`

func readPartRows(ctx context.Context, txn *sql.Tx, part messagePart) ([]partRow, bool, error) {
	rows, err := txn.QueryContext(ctx, partRowsSQL, part.network, part.accountID, part.portalID, part.receiverID, part.messageID, part.partID)
	if err != nil {
		return nil, false, fmt.Errorf("read message part: %w", err)
	}
	var found []partRow
	for rows.Next() {
		var row partRow
		if err := rows.Scan(&row.sequence, &row.original, &row.text); err != nil {
			return nil, false, errors.Join(fmt.Errorf("scan message part: %w", err), rows.Close())
		}
		found = append(found, row)
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, false, fmt.Errorf("read message part: %w", err)
	}
	var removed bool
	err = txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM local_message_removal
		WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?)`,
		part.network, part.accountID, part.portalID, part.receiverID, part.messageID).Scan(&removed)
	if err != nil {
		return nil, false, fmt.Errorf("read message removal: %w", err)
	}
	return found, removed, nil
}

// currentText picks the rows whose text the timeline shows for a part: its
// latest edit, else its original rows. A removed message shows none.
func currentText(rows []partRow, removed bool) []partRow {
	if removed {
		return nil
	}
	var current []partRow
	for _, row := range rows {
		if !row.original {
			current = []partRow{row}
		}
	}
	if current == nil {
		for _, row := range rows {
			if row.original {
				current = append(current, row)
			}
		}
	}
	kept := current[:0]
	for _, row := range current {
		if row.text != "" {
			kept = append(kept, row)
		}
	}
	return kept
}

// indexMessagePart makes local_event_search hold exactly the part's current
// text, inside the transaction that changed the part.
func indexMessagePart(ctx context.Context, txn *sql.Tx, part messagePart) error {
	rows, removed, err := readPartRows(ctx, txn, part)
	if err != nil {
		return err
	}
	for _, row := range rows {
		if _, err := txn.ExecContext(ctx, `DELETE FROM local_event_search WHERE rowid=?`, row.sequence); err != nil {
			return fmt.Errorf("remove message search row: %w", err)
		}
	}
	chatKey := ChatKey(part.network, part.accountID, part.portalID)
	for _, row := range currentText(rows, removed) {
		_, err := txn.ExecContext(ctx, `INSERT INTO local_event_search(rowid, body, chat_key) VALUES (?, ?, ?)`,
			row.sequence, searchtext.IndexText(row.text), chatKey)
		if err != nil {
			return fmt.Errorf("index message text: %w", err)
		}
	}
	return nil
}

// unindexMessageSQL deletes a message's index rows by key.
const unindexMessageSQL = `DELETE FROM local_event_search WHERE rowid IN (SELECT sequence FROM local_event
	WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?)`

// unindexMessage removes every part of a removed message from the index.
func unindexMessage(ctx context.Context, txn *sql.Tx, network, accountID, portalID, receiverID, messageID string) error {
	_, err := txn.ExecContext(ctx, unindexMessageSQL, network, accountID, portalID, receiverID, messageID)
	if err != nil {
		return fmt.Errorf("remove message from search: %w", err)
	}
	return nil
}

// searchIndexBatch indexes the next rows that existed before upgrade 18, in
// sequence order, and advances the backfill cursor in the same commit. It
// reports whether the backfill is complete.
func (store *Store) searchIndexBatch(parent context.Context) (bool, error) {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	txn, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer txn.Rollback()
	var target, cursor int64
	if err := txn.QueryRowContext(ctx, `SELECT target_sequence, cursor_sequence FROM local_event_search_progress WHERE id=1`).Scan(&target, &cursor); err != nil {
		return false, fmt.Errorf("read search backfill progress: %w", err)
	}
	if cursor == target {
		return true, txn.Commit()
	}
	parts, last, err := backfillParts(ctx, txn, cursor, target)
	if err != nil {
		return false, err
	}
	for _, part := range parts {
		if err := indexMessagePart(ctx, txn, part); err != nil {
			return false, err
		}
	}
	result, err := txn.ExecContext(ctx, `UPDATE local_event_search_progress SET cursor_sequence=?
		WHERE id=1 AND target_sequence=? AND cursor_sequence=?`, last, target, cursor)
	if err != nil {
		return false, fmt.Errorf("advance search backfill: %w", err)
	}
	if count, err := result.RowsAffected(); err != nil || count != 1 {
		return false, errors.Join(errors.New("search backfill progress changed underneath"), err)
	}
	if err := txn.Commit(); err != nil {
		return false, fmt.Errorf("commit search backfill: %w", err)
	}
	return last == target, nil
}

// backfillParts lists the distinct chat message parts of the next batch of
// rows after cursor, and the sequence the batch ends at. Rows outside an
// account-local chat are never shown, so they are not indexed.
func backfillParts(ctx context.Context, txn *sql.Tx, cursor, target int64) ([]messagePart, int64, error) {
	rows, err := txn.QueryContext(ctx, `SELECT sequence, network, account_id, portal_id, receiver_id, message_id, part_id
		FROM local_event WHERE sequence > ? AND sequence <= ? ORDER BY sequence LIMIT ?`, cursor, target, searchIndexBatchRows)
	if err != nil {
		return nil, 0, fmt.Errorf("read search backfill rows: %w", err)
	}
	last, seen := target, map[messagePart]bool{}
	var parts []messagePart
	read := 0
	for rows.Next() {
		var sequence int64
		var part messagePart
		if err := rows.Scan(&sequence, &part.network, &part.accountID, &part.portalID, &part.receiverID, &part.messageID, &part.partID); err != nil {
			return nil, 0, errors.Join(fmt.Errorf("scan search backfill row: %w", err), rows.Close())
		}
		read++
		last = sequence
		if part.receiverID == part.accountID && validNetwork(part.network) && !seen[part] {
			seen[part] = true
			parts = append(parts, part)
		}
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, 0, fmt.Errorf("read search backfill rows: %w", err)
	}
	if read < searchIndexBatchRows {
		last = target
	}
	return parts, last, nil
}

func validNetwork(network string) bool {
	return network == "whatsapp" || network == "instagram" || network == "facebook_messenger"
}
