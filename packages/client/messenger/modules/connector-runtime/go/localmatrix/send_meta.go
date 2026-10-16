package localmatrix

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Messenger and Instagram sends (M15). A WhatsApp send is bound to its echo
// by the id it chose for the message (source_transaction_id, 3EB0…). The two
// Meta networks name a message only once they accept it, and answer with its
// id; the echo carries the same id. The command keeps that id
// (source_message_id), and the echo binds to it when it is saved, or the
// command binds to an echo that was saved first, so the order the answer and
// the echo arrive in does not matter. Meta sends have no link epoch (there is
// no pairing lineage to bind to).

// IsMetaNetwork reports whether a source network is Messenger or Instagram.
func IsMetaNetwork(network string) bool {
	return network == "instagram" || network == "facebook_messenger"
}

// ClaimMetaSend claims a Messenger or Instagram send durably, before any
// source call: the offline threading id the source dedupes on is the command's
// source transaction id. newClaim is false when the command was claimed
// before; the saved record is returned either way.
func (store *Store) ClaimMetaSend(ctx context.Context, command SendCommand, otid, eventID string) (SendOutboxRecord, bool, error) {
	if !IsMetaNetwork(command.Network) {
		return SendOutboxRecord{}, false, errors.New("invalid meta send")
	}
	return store.claimSend(ctx, command, otid, eventID, nil)
}

// SetMetaSendStatus ends a claimed Messenger or Instagram send that did not
// reach a confirmed message: a failure the source never saw, or an outcome
// nobody knows. A confirmed send goes through ConfirmMetaSend.
func (store *Store) SetMetaSendStatus(ctx context.Context, expected SendOutboxRecord, next SendStatus) (SendOutboxRecord, error) {
	command := expected.Command
	if !IsMetaNetwork(command.Network) || expected.LinkEpoch != nil || next == SendSourceConfirmed {
		return SendOutboxRecord{}, errors.New("invalid meta send transition")
	}
	record, err := store.UpdateSendStatus(ctx, command.AccountID, command.CommandID, expected.SourceTransactionID, next)
	if err != nil {
		return SendOutboxRecord{}, err
	}
	store.notifyChange(LocalChange{ChatKey: ChatKey(command.Network, command.AccountID, command.PortalID)})
	return record, nil
}

// ConfirmMetaSend records the message id the source answered a dispatched send
// with, and binds the echo when it is already saved. The write and the lookup
// share one transaction with the echo's own binding in SaveInbound, so one of
// the two always sees the other.
func (store *Store) ConfirmMetaSend(ctx context.Context, expected SendOutboxRecord, messageID string) (SendOutboxRecord, error) {
	command := expected.Command
	payload, err := json.Marshal(command)
	if err != nil {
		return SendOutboxRecord{}, err
	}
	if !IsMetaNetwork(command.Network) || expected.LinkEpoch != nil || !validSendID(messageID) {
		return SendOutboxRecord{}, errors.New("invalid meta send confirmation")
	}
	tx, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return SendOutboxRecord{}, err
	}
	defer tx.Rollback()
	saved, err := readSendOutbox(ctx, tx, command.AccountID, command.CommandID)
	if err != nil {
		return SendOutboxRecord{}, err
	}
	if saved.Payload != string(payload) || saved.SourceTransactionID != expected.SourceTransactionID || saved.LinkEpoch != nil || !saved.DispatchStarted {
		return SendOutboxRecord{}, errors.New("meta send identity differs")
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if saved.Status != SendSourceConfirmed {
		result, err := tx.ExecContext(ctx, `UPDATE local_send_outbox SET status='source_confirmed',source_message_id=?,updated_at=?
			WHERE account_id=? AND command_id=? AND source_transaction_id=? AND send_link_epoch IS NULL AND dispatch_started=1
			AND status IN ('queued','outcome_unknown') AND source_message_id IS NULL`,
			messageID, now, command.AccountID, command.CommandID, expected.SourceTransactionID)
		if err != nil {
			return SendOutboxRecord{}, err
		}
		if changed, err := result.RowsAffected(); err != nil || changed != 1 {
			return SendOutboxRecord{}, errors.New("meta send changed before confirmation")
		}
	}
	// The echo's first saved part, when the echo came before the answer.
	if _, err := tx.ExecContext(ctx, `UPDATE local_send_outbox SET echo_event_id=(
			SELECT e.event_id FROM local_event e
			WHERE e.network=? AND e.account_id=? AND e.portal_id=? AND e.receiver_id=? AND e.message_id=? AND e.revision_id IN ('','0')
			ORDER BY e.sequence LIMIT 1)
		WHERE account_id=? AND command_id=? AND echo_event_id IS NULL`,
		command.Network, command.AccountID, command.PortalID, command.AccountID, messageID,
		command.AccountID, command.CommandID); err != nil {
		return SendOutboxRecord{}, err
	}
	if err := tx.Commit(); err != nil {
		return SendOutboxRecord{}, err
	}
	store.notifyChange(LocalChange{ChatKey: ChatKey(command.Network, command.AccountID, command.PortalID)})
	fresh, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	record, err := readSendOutbox(fresh, store.db, command.AccountID, command.CommandID)
	return record.SendOutboxRecord, err
}

// bindMetaEcho binds the first saved part of an own message to the command
// that sent it, when the command already holds the message's id. Later parts
// of the same message, edits, and messages other people sent match nothing.
func (store *Store) bindMetaEcho(ctx context.Context, txn *sql.Tx, message InboundMessage, eventID string) error {
	if !IsMetaNetwork(message.Network) || (message.RevisionID != "" && message.RevisionID != "0") {
		return nil
	}
	_, err := txn.ExecContext(ctx, `UPDATE local_send_outbox SET echo_event_id=?,updated_at=?
		WHERE network=? AND account_id=? AND source_message_id=? AND send_link_epoch IS NULL
		AND dispatch_started=1 AND echo_event_id IS NULL AND json_extract(payload,'$.PortalID')=?`,
		eventID, time.Now().UTC().Format(time.RFC3339Nano),
		message.Network, message.AccountID, message.MessageID, message.PortalID)
	return err
}
