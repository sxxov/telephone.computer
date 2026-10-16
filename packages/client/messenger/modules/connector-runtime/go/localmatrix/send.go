package localmatrix

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/util/dbutil"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"time"
)

const MaxSendPageRecords = 16

type ownSendProof struct{ rawID string }

func qualifiedOwnSendProof(remote bridgev2.RemoteEvent, network string, meta *database.Message, original *time.Time) *ownSendProof {
	message, ok := remote.(*wa.WAMessageEvent)
	if original == nil || !ok || message == nil || message.MsgEvent == nil || message.MessageInfoWrapper == nil ||
		!message.Info.IsFromMe || !message.MsgEvent.Info.IsFromMe || sourceOriginalMessageAt(remote, network, meta) == nil {
		return nil
	}
	return &ownSendProof{rawID: message.Info.ID}
}

func (store *Store) ClaimLinkedSend(ctx context.Context, command SendCommand, rawID, eventID, epoch string) (SendOutboxRecord, bool, error) {
	if command.Network != "whatsapp" || len(epoch) != 48 {
		return SendOutboxRecord{}, false, errors.New("invalid linked send")
	}
	return store.claimSend(ctx, command, rawID, eventID, &epoch)
}

func (store *Store) claimSend(ctx context.Context, command SendCommand, rawID, eventID string, epoch *string) (SendOutboxRecord, bool, error) {
	if err := validateSendCommand(command); err != nil {
		return SendOutboxRecord{}, false, err
	}
	if !validSendID(rawID) || !validSendID(eventID) {
		return SendOutboxRecord{}, false, errors.New("invalid send identity")
	}
	payload, err := json.Marshal(command)
	if err != nil {
		return SendOutboxRecord{}, false, err
	}
	tx, err := store.db.BeginTx(ctx, nil)
	if err != nil {
		return SendOutboxRecord{}, false, err
	}
	defer tx.Rollback()
	if epoch != nil {
		var current string
		err = tx.QueryRowContext(ctx, `SELECT epoch FROM local_account_lineage WHERE network='whatsapp' AND account_id=? AND owner_id=? AND connection_id=? AND bridge_id='`+WhatsAppBridgeID+`'`, command.AccountID, OwnerID, store.connectionID).Scan(&current)
		if err != nil || current != *epoch {
			return SendOutboxRecord{}, false, errors.New("linked send lineage unavailable")
		}
	}
	saved, err := readSendOutbox(ctx, tx, command.AccountID, command.CommandID)
	newClaim := errors.Is(err, sql.ErrNoRows)
	if errors.Is(err, sql.ErrNoRows) {
		var sequence int64
		err = tx.QueryRowContext(ctx, `UPDATE local_send_cursor SET sequence=sequence+1 WHERE singleton=1 AND sequence<9223372036854775807 RETURNING sequence`).Scan(&sequence)
		if err != nil {
			return SendOutboxRecord{}, false, errors.New("send ordinal allocation failed")
		}
		now := time.Now().UTC().Format(time.RFC3339Nano)
		_, err = tx.ExecContext(ctx, `INSERT INTO local_send_outbox(network,account_id,command_id,payload,source_transaction_id,event_id,status,created_at,updated_at,send_sequence,send_link_epoch) VALUES (?,?,?,?,?,?,'queued',?,?,?,?)`, command.Network, command.AccountID, command.CommandID, string(payload), rawID, eventID, now, now, sequence, epoch)
		if err != nil {
			return SendOutboxRecord{}, false, err
		}
		saved, err = readSendOutbox(ctx, tx, command.AccountID, command.CommandID)
	}
	if err != nil {
		return SendOutboxRecord{}, false, err
	}
	if saved.Payload != string(payload) || ((epoch == nil) != (saved.LinkEpoch == nil)) || (epoch != nil && *saved.LinkEpoch != *epoch) {
		return SendOutboxRecord{}, false, errors.New("send command conflicts with original payload or lineage")
	}
	if err = tx.Commit(); err != nil {
		return SendOutboxRecord{}, false, err
	}
	if newClaim {
		store.notifyChange(LocalChange{ChatKey: ChatKey(command.Network, command.AccountID, command.PortalID)})
	}
	return saved.SendOutboxRecord, newClaim, nil
}

// Called only during exclusive mobile startup, before source admission.
func (store *Store) ReconcileInterruptedLinkedSends(ctx context.Context) error {
	// A Messenger or Instagram send has no link epoch; it is recovered the same way.
	_, err := store.db.ExecContext(ctx, `UPDATE local_send_outbox SET status='retryable_failure',updated_at=? WHERE status='queued' AND dispatch_started=0
		AND ((network='whatsapp' AND send_link_epoch IS NOT NULL) OR (network IN ('instagram','facebook_messenger') AND send_link_epoch IS NULL))`, time.Now().UTC().Format(time.RFC3339Nano))
	return err
}

func (store *Store) SetLinkedSendStatus(ctx context.Context, expected SendOutboxRecord, epoch string, next SendStatus, started bool) (SendOutboxRecord, error) {
	if (started && next != SendSourceConfirmed && next != SendOutcomeUnknown) || (!started && next != SendRetryableFailure) {
		return SendOutboxRecord{}, errors.New("invalid linked send transition")
	}
	payload, err := json.Marshal(expected.Command)
	if err != nil {
		return SendOutboxRecord{}, err
	}
	tx, err := store.db.BeginTx(ctx, nil)
	if err == nil {
		saved, readErr := readSendOutbox(ctx, tx, expected.Command.AccountID, expected.Command.CommandID)
		if readErr != nil {
			err = readErr
		} else if saved.Payload != string(payload) || saved.SourceTransactionID != expected.SourceTransactionID || saved.EventID != expected.EventID || saved.LinkEpoch == nil || *saved.LinkEpoch != epoch {
			err = errors.New("linked send identity differs")
		}
		if err == nil && saved.Status != SendSourceConfirmed {
			result, writeErr := tx.ExecContext(ctx, `UPDATE local_send_outbox SET status=?,updated_at=? WHERE account_id=? AND command_id=? AND source_transaction_id=? AND send_link_epoch=? AND dispatch_started=? AND status IN ('queued','outcome_unknown')`, next, time.Now().UTC().Format(time.RFC3339Nano), expected.Command.AccountID, expected.Command.CommandID, expected.SourceTransactionID, epoch, started)
			err = writeErr
			if err == nil {
				n, e := result.RowsAffected()
				err = e
				if err == nil && n != 1 {
					err = errors.New("linked send marker differs")
				}
			}
		}
		if err == nil {
			err = tx.Commit()
		}
		_ = tx.Rollback()
	}
	fresh, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	saved, readErr := readSendOutbox(fresh, store.db, expected.Command.AccountID, expected.Command.CommandID)
	if readErr == nil && saved.Payload == string(payload) && saved.SourceTransactionID == expected.SourceTransactionID && saved.EventID == expected.EventID && saved.LinkEpoch != nil && *saved.LinkEpoch == epoch && saved.DispatchStarted == started && (saved.Status == next || saved.Status == SendSourceConfirmed) {
		store.notifyChange(LocalChange{ChatKey: ChatKey(expected.Command.Network, expected.Command.AccountID, expected.Command.PortalID)})
		return saved.SendOutboxRecord, nil
	}
	return SendOutboxRecord{}, errors.Join(err, readErr, errors.New("send status not durably established"))
}

// Record is internal replay evidence; wire projections must omit it for canonical/removal bodies.
type SendView struct {
	Record      SendOutboxRecord
	Disposition string
	Message     *LocalMessage
	CanReply    bool
}

func (store *Store) ReadSendStatus(ctx context.Context, bridgeDB *database.Database, network, account, portal, commandID string) (*SendView, error) {
	if !validHistoryScope(network, account, portal) || !validSendID(commandID) || bridgeDB == nil || bridgeDB.RawDB != store.db || bridgeDB.BridgeID != BridgeID(network) {
		return nil, errors.New("invalid send status scope")
	}
	var result *SendView
	err := bridgeDB.DoTxn(ctx, nil, func(txCtx context.Context) error {
		saved, e := readSendOutbox(txCtx, bridgeDB.Execable(txCtx), account, commandID)
		if errors.Is(e, sql.ErrNoRows) {
			return nil
		}
		if e != nil {
			return e
		}
		if saved.Command.Network != network || saved.Command.PortalID != portal {
			return errors.New("send command belongs to another chat")
		}
		view, e := store.sendView(txCtx, bridgeDB, saved.SendOutboxRecord)
		if e == nil {
			result = &view
		}
		return e
	})
	return result, err
}

func (store *Store) ReadSendStatuses(ctx context.Context, bridgeDB *database.Database, network, account, portal string, before int64, limit int) ([]SendView, error) {
	if !validHistoryScope(network, account, portal) || before < 0 || limit < 1 || limit > MaxSendPageRecords || bridgeDB == nil || bridgeDB.RawDB != store.db || bridgeDB.BridgeID != BridgeID(network) {
		return nil, errors.New("invalid send page scope")
	}
	views := make([]SendView, 0, limit+1)
	err := bridgeDB.DoTxn(ctx, nil, func(txCtx context.Context) error {
		bound := ""
		args := []any{network, account, portal}
		if before > 0 {
			bound = " AND send_sequence<?"
			args = append(args, before)
		}
		args = append(args, limit+1)
		rows, e := bridgeDB.Execable(txCtx).QueryContext(txCtx, `SELECT command_id FROM local_send_outbox WHERE network=? AND account_id=? AND json_extract(payload,'$.PortalID')=?`+bound+` ORDER BY send_sequence DESC LIMIT ?`, args...)
		if e != nil {
			return e
		}
		ids := make([]string, 0, limit+1)
		for rows.Next() {
			var commandID string
			if e = rows.Scan(&commandID); e != nil {
				rows.Close()
				return e
			}
			ids = append(ids, commandID)
		}
		e = rows.Err()
		rows.Close()
		if e != nil {
			return e
		}
		for _, commandID := range ids {
			saved, e := readSendOutbox(txCtx, bridgeDB.Execable(txCtx), account, commandID)
			if e != nil {
				return e
			}
			view, e := store.sendView(txCtx, bridgeDB, saved.SendOutboxRecord)
			if e != nil {
				return e
			}
			views = append(views, view)
		}
		return nil
	})
	return views, err
}

func (store *Store) sendView(ctx context.Context, bridgeDB *database.Database, record SendOutboxRecord) (SendView, error) {
	result := SendView{Record: record, Disposition: "provisional"}
	if record.EchoEventID == nil {
		return result, nil
	}
	var network, account, portal, receiver, messageID, part string
	// A WhatsApp echo carries its original time and the link epoch; a Messenger
	// or Instagram echo carries neither (ConfirmMetaSend, bindMetaEcho).
	echoQuery := `SELECT network,account_id,portal_id,receiver_id,message_id,part_id FROM local_event WHERE event_id=? AND original_message_at IS NOT NULL AND link_epoch=?`
	echoArgs := []any{*record.EchoEventID, record.LinkEpoch}
	if record.LinkEpoch == nil {
		echoQuery = `SELECT network,account_id,portal_id,receiver_id,message_id,part_id FROM local_event WHERE event_id=? AND original_message_at IS NULL AND link_epoch IS NULL`
		echoArgs = echoArgs[:1]
	}
	err := bridgeDB.Execable(ctx).QueryRowContext(ctx, echoQuery, echoArgs...).Scan(&network, &account, &portal, &receiver, &messageID, &part)
	if err != nil || network != record.Command.Network || account != record.Command.AccountID || portal != record.Command.PortalID || receiver != account {
		return SendView{}, errors.New("bound send observation unavailable")
	}
	message, err := store.currentSendMessage(ctx, bridgeDB.Execable(ctx), network, account, portal, messageID, part)
	if err != nil || message == nil {
		return SendView{}, errors.Join(err, errors.New("bound send observation unavailable"))
	}
	result.Message = message
	result.Disposition = "canonical"
	if message.Removed {
		result.Disposition = "removed"
		return result, nil
	}
	mapping, err := bridgeDB.Message.GetPartByID(ctx, networkid.UserLoginID(account), networkid.MessageID(messageID), networkid.PartID(part))
	if err != nil {
		return SendView{}, err
	}
	result.CanReply = mapping != nil && mapping.Room == (networkid.PortalKey{ID: networkid.PortalID(portal), Receiver: networkid.UserLoginID(account)})
	return result, nil
}

func (store *Store) currentSendMessage(ctx context.Context, query dbutil.Execable, network, account, portal, messageID, part string) (*LocalMessage, error) {
	var item LocalMessage
	var sourceTime, observed, original, replyPart sql.NullString
	err := query.QueryRowContext(ctx, `SELECT e.sequence,e.event_id,e.network,e.account_id,e.portal_id,e.receiver_id,e.message_id,e.part_id,e.revision_id,e.sender_id,e.source_time,e.observed_at,e.text,e.reply_to_id,e.reply_to_part_id,e.media_handle,e.original_message_at,EXISTS(SELECT 1 FROM local_message_removal r WHERE r.network=e.network AND r.account_id=e.account_id AND r.portal_id=e.portal_id AND r.receiver_id=e.receiver_id AND r.message_id=e.message_id) FROM local_event e WHERE e.network=? AND e.account_id=? AND e.portal_id=? AND e.receiver_id=? AND e.message_id=? AND e.part_id=? ORDER BY e.sequence DESC LIMIT 1`, network, account, portal, account, messageID, part).Scan(&item.Sequence, &item.EventID, &item.Network, &item.AccountID, &item.PortalID, &item.ReceiverID, &item.MessageID, &item.PartID, &item.RevisionID, &item.SenderID, &sourceTime, &observed, &item.Text, &item.ReplyToID, &replyPart, &item.MediaHandle, &original, &item.Removed)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if item.Removed {
		item.Text = ""
		item.MediaHandle = ""
		return &item, nil
	}
	item.SourceTime, err = time.Parse(time.RFC3339Nano, sourceTime.String)
	if err != nil || !sourceTime.Valid {
		return nil, errors.New("invalid stored source time")
	}
	if observed.Valid {
		at, e := time.Parse(time.RFC3339Nano, observed.String)
		if e != nil {
			return nil, errors.New("invalid stored observation time")
		}
		item.ObservedAt = &at
	}
	if original.Valid {
		at, e := time.Parse(time.RFC3339Nano, original.String)
		if e != nil || at.IsZero() || at.UTC().Format(time.RFC3339Nano) != original.String || !at.Equal(item.SourceTime) || item.Network != "whatsapp" || (item.RevisionID != "" && item.RevisionID != "0") {
			return nil, errors.New("invalid stored original message time")
		}
		item.OriginalMessageAt = &at
	}
	if replyPart.Valid {
		item.ReplyToPartID = &replyPart.String
	}
	return &item, nil
}

// Reply selection and send admission use the same current-revision snapshot.
type ReplyDisplay struct {
	Kind      string
	Message   *LocalMessage
	CanReply  bool
	CommandID string
	Text      string
}

// ownRawID/ownMessageIDs are supplied only after native retained-sender validation.
// This display read does not grant send admission or create a source observation.
func (store *Store) ReadReplyDisplay(ctx context.Context, bridgeDB *database.Database, network, account, portal, messageID string, part *string, revision, ownRawID string, ownMessageIDs []string) (ReplyDisplay, error) {
	result := ReplyDisplay{Kind: "unavailable"}
	if !validHistoryScope(network, account, portal) || !validSendID(messageID) || bridgeDB == nil || bridgeDB.RawDB != store.db || bridgeDB.BridgeID != BridgeID(network) || len(ownMessageIDs) > 2 {
		return result, errors.New("invalid quote scope")
	}
	err := bridgeDB.DoTxn(ctx, nil, func(txCtx context.Context) error {
		query := bridgeDB.Execable(txCtx)
		var count int
		if err := query.QueryRowContext(txCtx, `SELECT count(DISTINCT part_id) FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?`, network, account, portal, account, messageID).Scan(&count); err != nil {
			return err
		}
		if count > 0 {
			selected := ""
			if part == nil {
				if count != 1 {
					return nil
				}
				if err := query.QueryRowContext(txCtx, `SELECT part_id FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? LIMIT 1`, network, account, portal, account, messageID).Scan(&selected); err != nil {
					return err
				}
			} else {
				selected = *part
			}
			item, err := store.currentSendMessage(txCtx, query, network, account, portal, messageID, selected)
			if err != nil {
				return err
			}
			if item == nil || item.Removed || (revision != "" && item.RevisionID != revision && !(revision == "0" && item.RevisionID == "")) {
				return nil
			}
			mapped, err := bridgeDB.Message.GetPartByID(txCtx, networkid.UserLoginID(account), networkid.MessageID(messageID), networkid.PartID(selected))
			if err != nil {
				return err
			}
			result = ReplyDisplay{Kind: "observed", Message: item, CanReply: mapped != nil && mapped.Room == (networkid.PortalKey{ID: networkid.PortalID(portal), Receiver: networkid.UserLoginID(account)})}
			return nil
		}
		if network != "whatsapp" || ownRawID == "" || !validSendID(ownRawID) || len(ownMessageIDs) == 0 || (part != nil && *part != "") || (revision != "" && revision != "0") {
			return nil
		}
		matched := false
		for _, candidate := range ownMessageIDs {
			if candidate == messageID {
				matched = true
			}
		}
		if !matched {
			return nil
		}
		for _, candidate := range append([]string{messageID}, ownMessageIDs...) {
			if !validSendID(candidate) {
				return nil
			}
			var conflict bool
			if err := query.QueryRowContext(txCtx, `SELECT EXISTS(SELECT 1 FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?) OR EXISTS(SELECT 1 FROM local_message_removal WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?)`, network, account, portal, account, candidate, network, account, portal, account, candidate).Scan(&conflict); err != nil {
				return err
			}
			if conflict {
				return nil
			}
		}
		if err := query.QueryRowContext(txCtx, `SELECT count(*) FROM local_send_outbox WHERE network=? AND account_id=? AND source_transaction_id=?`, network, account, ownRawID).Scan(&count); err != nil {
			return err
		}
		if count != 1 {
			return nil
		}
		var commandID string
		var payload sql.NullString
		err := query.QueryRowContext(txCtx, `SELECT o.command_id,CASE WHEN length(CAST(o.payload AS BLOB))<=262144 THEN o.payload END FROM local_send_outbox o JOIN local_account_lineage l ON l.network=o.network AND l.account_id=o.account_id AND l.epoch=o.send_link_epoch WHERE o.network='whatsapp' AND o.account_id=? AND o.source_transaction_id=? AND o.status='source_confirmed' AND o.dispatch_started=1 AND o.echo_event_id IS NULL AND l.owner_id=? AND l.connection_id=? AND l.bridge_id='`+WhatsAppBridgeID+`'`, account, ownRawID, OwnerID, store.connectionID).Scan(&commandID, &payload)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		var command SendCommand
		if !payload.Valid || json.Unmarshal([]byte(payload.String), &command) != nil || validateSendCommand(command) != nil || command.Network != network || command.AccountID != account || command.PortalID != portal || command.CommandID != commandID {
			return nil
		}
		result = ReplyDisplay{Kind: "accepted_local_send", CommandID: commandID, Text: command.Text}
		return nil
	})
	return result, err
}

func (store *Store) ReadReplyTarget(ctx context.Context, bridgeDB *database.Database, network, account, portal, messageID string, part *string, revision string) (*database.Message, error) {
	if !validHistoryScope(network, account, portal) || !validSendID(messageID) || bridgeDB == nil || bridgeDB.RawDB != store.db || bridgeDB.BridgeID != BridgeID(network) {
		return nil, errors.New("invalid reply scope")
	}
	var target *database.Message
	err := bridgeDB.DoTxn(ctx, nil, func(txCtx context.Context) error {
		selected := ""
		if part != nil {
			selected = *part
		}
		if part == nil {
			var count int
			if e := bridgeDB.Execable(txCtx).QueryRowContext(txCtx, `SELECT count(DISTINCT part_id) FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?`, network, account, portal, account, messageID).Scan(&count); e != nil {
				return e
			}
			if count != 1 {
				return nil
			}
			if e := bridgeDB.Execable(txCtx).QueryRowContext(txCtx, `SELECT part_id FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? LIMIT 1`, network, account, portal, account, messageID).Scan(&selected); e != nil {
				return e
			}
		}
		item, e := store.currentSendMessage(txCtx, bridgeDB.Execable(txCtx), network, account, portal, messageID, selected)
		if e != nil {
			return e
		}
		if revision == "" {
			revision = "0"
		}
		if item == nil || item.Removed || item.RevisionID != revision {
			return nil
		}
		mapped, e := bridgeDB.Message.GetPartByID(txCtx, networkid.UserLoginID(account), networkid.MessageID(messageID), networkid.PartID(selected))
		if e != nil {
			return e
		}
		if mapped != nil && mapped.Room == (networkid.PortalKey{ID: networkid.PortalID(portal), Receiver: networkid.UserLoginID(account)}) {
			target = mapped
		}
		return nil
	})
	return target, err
}

func (store *Store) bindOwnSendProof(ctx context.Context, txn *sql.Tx, message InboundMessage, eventID string) error {
	if message.ownSendProof == nil {
		return nil
	}
	var commandID, payload, status string
	var bound, epoch sql.NullString
	var started int
	err := txn.QueryRowContext(ctx, `SELECT command_id,payload,send_link_epoch,echo_event_id,dispatch_started,status FROM local_send_outbox WHERE network='whatsapp' AND account_id=? AND source_transaction_id=? AND send_link_epoch IS NOT NULL`, message.AccountID, message.ownSendProof.rawID).Scan(&commandID, &payload, &epoch, &bound, &started, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var command SendCommand
	if err = json.Unmarshal([]byte(payload), &command); err != nil {
		return err
	}
	var actualEpoch string
	err = txn.QueryRowContext(ctx, `SELECT link_epoch FROM local_event WHERE event_id=?`, eventID).Scan(&actualEpoch)
	if err != nil {
		return err
	}
	if (status != string(SendQueued) && status != string(SendOutcomeUnknown) && status != string(SendSourceConfirmed)) || started != 1 || message.OriginalMessageAt == nil || !epoch.Valid || epoch.String != actualEpoch || command.Network != message.Network || command.AccountID != message.AccountID || command.PortalID != message.PortalID || message.PartID != "" || message.RevisionID != "0" || (bound.Valid && bound.String != eventID) {
		return nil // Authentic source observation persists; conflicting/legacy command is not bound.
	}
	result, err := txn.ExecContext(ctx, `UPDATE local_send_outbox SET echo_event_id=?,status='source_confirmed',updated_at=? WHERE account_id=? AND command_id=? AND source_transaction_id=? AND send_link_epoch=? AND dispatch_started=1 AND status IN ('queued','outcome_unknown','source_confirmed')`, eventID, time.Now().UTC().Format(time.RFC3339Nano), message.AccountID, commandID, message.ownSendProof.rawID, epoch.String)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return errors.New("own echo binding changed")
	}
	return nil
}
