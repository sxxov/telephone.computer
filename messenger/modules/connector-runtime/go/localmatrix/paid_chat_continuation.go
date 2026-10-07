package localmatrix

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"strconv"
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

// These are the transport identities persisted with the original batch. Grant
// and socket identities belong to control and are not present in native storage.
type SavedPaidUploadTransport struct {
	SessionID       string `json:"sessionId"`
	ReservationID   string `json:"reservationId"`
	WorkerFence     int64  `json:"workerFence"`
	LeaseID         string `json:"leaseId"`
	LeaseGeneration int64  `json:"leaseGeneration"`
}

type SavedPaidUpload struct {
	Kind, Reason, OriginalGeneration          string
	Scope                                     PaidPreparationScope
	Upload                                    PaidUpload
	OriginalTransport                         SavedPaidUploadTransport
	Lookup                                    PaidChatTerminalLookup
	LookupDigest, BindingDigest, MemberDigest string
}

// Reconstruct only a named original obligation. No receipt, disposition,
// transport, preparation cursor or original batch is modified by this read.
func (store *Store) ReadSavedPaidChatUpload(ctx context.Context, txn *sql.Tx, controlOrigin, actorID, installationID, batchID string) (SavedPaidUpload, error) {
	result := SavedPaidUpload{Kind: "saved_blocked", Reason: "batch_conflict"}
	if txn == nil || !preparationText(controlOrigin, 512) || !preparationText(actorID, 1024) ||
		!preparationText(installationID, 1024) || !uploadWindowHex(batchID, 64) {
		return result, ErrPaidPreparation
	}
	saved, err := store.readTerminalBatch(ctx, txn, controlOrigin, actorID, batchID)
	if err != nil || saved.scope.InstallationID != installationID {
		return result, nil
	}
	var state string
	var accepted bool
	if err = txn.QueryRowContext(ctx, `SELECT state,EXISTS(SELECT 1 FROM local_paid_upload_terminal WHERE batch_id=?) FROM local_paid_upload_batch WHERE batch_id=?`, batchID, batchID).Scan(&state, &accepted); err != nil {
		return result, err
	}
	if accepted || (state != "pending" && state != "received") {
		return result, nil
	}
	epoch, err := store.ReadWhatsAppPreparationEpoch(ctx, txn, saved.scope.AccountID)
	if err != nil || epoch != saved.scope.LinkEpoch {
		result.Reason = "source_changed"
		return result, nil
	}
	prepared, err := verifyPreparationWindow(ctx, txn, saved.scope, saved.scopeID, saved.windowID)
	if err != nil {
		result.Reason = "source_changed"
		return result, nil
	}
	evidence, err := readTerminalEvidence(ctx, txn, saved, prepared, batchID)
	if err != nil {
		return result, nil
	}
	body := paidUploadBody{Version: 2, ConnectionID: saved.scope.ConnectionID, ConnectionGeneration: saved.generation,
		Chat: paidUploadChat{"whatsapp", saved.scope.AccountID, saved.scope.PortalID}, After: strconv.FormatInt(saved.subsetAfter, 10),
		Through: strconv.FormatInt(saved.subsetThrough, 10), Observations: make([]paidUploadObservation, 0, saved.count)}
	for _, member := range evidence.members {
		observation, disposition, readErr := readPaidUploadObservation(ctx, txn, saved.scope, member)
		if errors.Is(readErr, sql.ErrNoRows) || (readErr == nil && disposition != "eligible") {
			result.Reason = "source_changed"
			return result, nil
		}
		if readErr != nil {
			return result, readErr
		}
		body.Observations = append(body.Observations, observation)
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		return result, err
	}
	bodyHash := sha256.Sum256(encoded)
	if int64(len(encoded)) != saved.bodyBytes || hex.EncodeToString(bodyHash[:]) != saved.bodySHA256 || int64(len(body.Observations)) != saved.count {
		result.Reason = "source_changed"
		return result, nil
	}
	lookupHash, bindingHash, memberHash := sha256.Sum256(evidence.lookupBinding), sha256.Sum256(evidence.uploadBinding), sha256.Sum256(evidence.memberBinding)
	result.Kind, result.Reason = "saved_ready", ""
	result.Scope, result.OriginalGeneration = saved.scope, saved.generation
	result.Upload = PaidUpload{Kind: "saved_ready", ScopeID: saved.scopeID, Window: prepared.Window, SubsetAfter: saved.subsetAfter,
		SubsetThrough: saved.subsetThrough, EncoderVersion: int(saved.encoderVersion), BatchID: batchID, BodyJSON: string(encoded),
		BodySHA256: saved.bodySHA256, BodyBytes: saved.bodyBytes, ObservationCount: saved.count}
	result.OriginalTransport = SavedPaidUploadTransport{saved.sessionID, saved.reservationID, saved.workerFence, saved.leaseID, saved.leaseGeneration}
	result.Lookup = evidence.lookup
	result.LookupDigest, result.BindingDigest, result.MemberDigest = hex.EncodeToString(lookupHash[:]), hex.EncodeToString(bindingHash[:]), hex.EncodeToString(memberHash[:])
	return result, nil
}
