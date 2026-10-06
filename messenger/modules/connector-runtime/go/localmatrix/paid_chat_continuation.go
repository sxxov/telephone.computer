package localmatrix

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
)

type PaidUploadContinuation struct {
	Kind               string
	SubsetAfter        int64
	Reason             string
	UnresolvedReceipts bool
}

type paidReceiptInterval struct {
	after, through int64
	state          string
	accepted       bool
}

type paidReceiptCoverage struct {
	continuation PaidUploadContinuation
	intervals    []paidReceiptInterval
	accepted     map[int64]bool
}

// The read budget bounds retained attempts across reservations. Excess history
// remains intact and unavailable; this is distinct from the reservation limit.
func (store *Store) readPaidReceiptCoverage(ctx context.Context, txn *sql.Tx, scope PaidPreparationScope, scopeID int64, prepared PaidPreparationWindow) (paidReceiptCoverage, error) {
	result := paidReceiptCoverage{continuation: PaidUploadContinuation{Kind: "ready", SubsetAfter: prepared.Window.AfterSequence}, accepted: make(map[int64]bool)}
	rows, err := txn.QueryContext(ctx, `SELECT batch_id,state FROM local_paid_upload_batch
 WHERE scope_id=? AND window_id=? ORDER BY subset_after LIMIT 101`, scopeID, prepared.Window.ID)
	if err != nil {
		return result, err
	}
	type candidate struct{ id, state string }
	candidates := make([]candidate, 0, 100)
	for rows.Next() {
		var batch candidate
		if rows.Scan(&batch.id, &batch.state) != nil || len(candidates) == 100 || !uploadWindowHex(batch.id, 64) ||
			(batch.state != "pending" && batch.state != "received" && batch.state != "unreplayable") {
			rows.Close()
			return result, ErrPaidPreparation
		}
		candidates = append(candidates, batch)
	}
	rowErr, closeErr := rows.Err(), rows.Close()
	if rowErr != nil || closeErr != nil {
		return result, ErrPaidPreparation
	}
	for _, batch := range candidates {
		saved, err := store.readTerminalBatch(ctx, txn, scope.ControlOrigin, scope.ActorID, batch.id)
		if err != nil || saved.scope != scope || saved.scopeID != scopeID || saved.windowID != prepared.Window.ID {
			return result, ErrPaidPreparation
		}
		evidence, err := readTerminalEvidence(ctx, txn, saved, prepared, batch.id)
		if err != nil {
			return result, err
		}
		var lookup, upload, members []byte
		var payload, acceptanceID, acceptanceDigest sql.NullString
		err = txn.QueryRowContext(ctx, `SELECT
 CASE WHEN typeof(lookup_binding)='blob' AND length(lookup_binding)<=262144 THEN lookup_binding END,
 CASE WHEN typeof(upload_binding)='blob' AND length(upload_binding)<=262144 THEN upload_binding END,
 CASE WHEN typeof(member_binding)='blob' AND length(member_binding)<=262144 THEN member_binding END,
 CASE WHEN typeof(terminal_payload)='text' AND length(CAST(terminal_payload AS BLOB))<=4096 THEN terminal_payload END,
 CASE WHEN length(acceptance_id)=64 THEN acceptance_id END,
 CASE WHEN length(acceptance_digest)=64 THEN acceptance_digest END
 FROM local_paid_upload_terminal WHERE batch_id=?`, batch.id).Scan(&lookup, &upload, &members, &payload, &acceptanceID, &acceptanceDigest)
		interval := paidReceiptInterval{saved.subsetAfter, saved.subsetThrough, batch.state, false}
		if errors.Is(err, sql.ErrNoRows) {
			result.continuation.UnresolvedReceipts = true
		} else {
			if err != nil || !payload.Valid || !acceptanceID.Valid || !acceptanceDigest.Valid ||
				!bytes.Equal(lookup, evidence.lookupBinding) || !bytes.Equal(upload, evidence.uploadBinding) || !bytes.Equal(members, evidence.memberBinding) {
				return result, ErrPaidPreparation
			}
			var terminal PaidChatTerminal
			decoder := json.NewDecoder(bytes.NewBufferString(payload.String))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&terminal) != nil || decoder.Decode(new(any)) != io.EOF || validateTerminalEvidence(terminal, saved, evidence) != nil ||
				terminal.AcceptanceID != acceptanceID.String || terminal.AcceptanceDigest != acceptanceDigest.String {
				return result, ErrPaidPreparation
			}
			canonical, err := json.Marshal(terminal)
			if err != nil || string(canonical) != payload.String {
				return result, ErrPaidPreparation
			}
			interval.accepted = true
			for _, member := range evidence.members {
				result.accepted[member.Sequence] = true
			}
		}
		result.intervals = append(result.intervals, interval)
	}
	frontier := prepared.Window.AfterSequence
	for step := 0; step < len(prepared.members); step++ {
		next := frontier
		for _, interval := range result.intervals {
			if interval.accepted && interval.after <= frontier && interval.through > next {
				next = interval.through
			}
		}
		if next == frontier {
			break
		}
		frontier = next
	}
	previous := prepared.Window.AfterSequence
	for _, member := range prepared.members {
		_, disposition, err := readPaidUploadObservation(ctx, txn, scope, member)
		if err != nil {
			return result, err
		}
		if disposition == "eligible" && member.Sequence <= frontier && !result.accepted[member.Sequence] {
			result.continuation.Kind, result.continuation.Reason, result.continuation.SubsetAfter = "blocked", "source_changed", previous
			return result, nil
		}
		previous = member.Sequence
	}
	result.continuation.SubsetAfter = frontier
	if reason := result.blockingReason(frontier, frontier); reason != "" {
		result.continuation.Kind, result.continuation.Reason = "blocked", reason
	} else if frontier == prepared.Window.ThroughSequence {
		result.continuation.Kind = "complete"
	}
	return result, nil
}

func (coverage paidReceiptCoverage) blockingReason(after, through int64) string {
	reason := ""
	for _, interval := range coverage.intervals {
		crosses := interval.after < through || (after == through && interval.after == through)
		if !interval.accepted && crosses && interval.through > after {
			if interval.state == "unreplayable" {
				return "source_changed"
			}
			reason = "pending_receipt"
		}
	}
	return reason
}
