package localmatrix

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const MaxPaidUploadBytes = 1048576
const maxNewPaidUploadObservations = 1

type PaidUploadTransport struct {
	Version         int    `json:"version"`
	SessionID       string `json:"sessionId"`
	ReservationID   string `json:"reservationId"`
	GrantID         string `json:"grantId"`
	SocketID        string `json:"socketId"`
	LeaseID         string `json:"leaseId"`
	LeaseGeneration int64  `json:"leaseGeneration"`
	WorkerFence     int64  `json:"workerFence"`
}

func (transport PaidUploadTransport) Validate() error {
	if transport.Version != 1 || transport.WorkerFence <= 0 || transport.WorkerFence > 9007199254740991 ||
		transport.LeaseGeneration < 0 || transport.LeaseGeneration > 9007199254740991 {
		return errors.New("invalid paid upload transport")
	}
	for _, value := range []string{transport.SessionID, transport.ReservationID, transport.GrantID, transport.SocketID, transport.LeaseID} {
		if !preparationText(value, 1024) {
			return errors.New("invalid paid upload transport identity")
		}
	}
	return nil
}

type PaidUpload struct {
	Kind                                           string
	ScopeID                                        int64
	Window                                         UploadWindow
	SubsetAfter, SubsetThrough                     int64
	EncoderVersion                                 int
	BatchID, BodyJSON, BodySHA256, Reason          string
	BodyBytes, ObservationCount, Pending, Deferred int64
}

type paidUploadChat struct {
	Network        string `json:"network"`
	AccountID      string `json:"accountId"`
	ConversationID string `json:"conversationId"`
}
type paidUploadSource struct {
	Chat      paidUploadChat `json:"chat"`
	MessageID string         `json:"messageId"`
	PartID    *string        `json:"partId,omitempty"`
}
type paidUploadObservation struct {
	Kind              string            `json:"kind"`
	Sequence          string            `json:"sequence"`
	EventID           string            `json:"eventId"`
	ObservedAt        *string           `json:"observedAt"`
	Source            paidUploadSource  `json:"source"`
	SenderID          string            `json:"senderId"`
	SourceTimestamp   string            `json:"sourceTimestamp"`
	OriginalMessageAt *string           `json:"originalMessageAt"`
	Text              string            `json:"text"`
	ReplyTo           *paidUploadSource `json:"replyTo,omitempty"`
}
type paidUploadBody struct {
	Version              int                     `json:"version"`
	ConnectionID         string                  `json:"connectionId"`
	ConnectionGeneration string                  `json:"connectionGeneration"`
	Chat                 paidUploadChat          `json:"chat"`
	After                string                  `json:"after"`
	Through              string                  `json:"through"`
	Observations         []paidUploadObservation `json:"observations"`
}

func readPaidPreparationScope(ctx context.Context, txn *sql.Tx, scope PaidPreparationScope) (int64, error) {
	saved := PaidPreparationScope{Version: 1}
	var id, cursor int64
	err := txn.QueryRowContext(ctx, `SELECT `+preparationScopeColumns+` FROM local_paid_prep_scope
 WHERE control_origin=? AND actor_id=? AND installation_id=? AND source_link_id=? AND group_id=? AND portal_id=?
 AND group_access_revision=? AND selection_revision=? AND assignment_id=? AND assignment_epoch=?`,
		scope.ControlOrigin, scope.ActorID, scope.InstallationID, scope.SourceLinkID, scope.GroupID, scope.PortalID, scope.AccessRevision, scope.RuleRevision, scope.AssignmentID, scope.AssignmentEpoch).Scan(
		&id, &saved.ControlOrigin, &saved.ActorID, &saved.InstallationID, &saved.RegistrationID, &saved.SourceLinkID, &saved.OwnerConnectionID, &saved.ConnectionID,
		&saved.Network, &saved.AccountID, &saved.LinkEpoch, &saved.GroupID, &saved.PortalID, &saved.AccessRevision, &saved.RuleRevision, &saved.SelectionMode, &saved.AssignmentID, &saved.AssignmentEpoch, &cursor)
	if err != nil || id <= 0 || cursor < 0 || saved != scope || saved.Validate() != nil {
		return 0, ErrPaidPreparation
	}
	return id, nil
}

func canonicalUploadInstant(value string) bool {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	return err == nil && !parsed.IsZero() && parsed.UTC().Format(time.RFC3339Nano) == value
}

func readPaidUploadObservation(ctx context.Context, txn *sql.Tx, scope PaidPreparationScope, member UploadWindowMember) (paidUploadObservation, string, error) {
	result := paidUploadObservation{}
	disposition := preparationDisposition(scope, member)
	if disposition != "selected_candidate" {
		return result, disposition, nil
	}
	if member.Kind != "event" || member.PartID == nil || member.RevisionID == nil || (*member.RevisionID != "" && *member.RevisionID != "0") {
		return result, "deferred_provenance", nil
	}
	var removed bool
	err := txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM local_message_removal WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?)`,
		member.Network, member.AccountID, member.PortalID, member.ReceiverID, member.MessageID).Scan(&removed)
	if err != nil {
		return result, "", err
	}
	if removed {
		return result, "deferred_removed", nil
	}
	var otherParentEvidence bool
	err = txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM local_event
 WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?
 AND NOT (sequence=? AND event_id=?) LIMIT 1)`,
		member.Network, member.AccountID, member.PortalID, member.ReceiverID, member.MessageID, member.Sequence, member.EventID).Scan(&otherParentEvidence)
	if err != nil {
		return result, "", err
	}
	if otherParentEvidence {
		return result, "deferred_variant", nil
	}
	var sender, sourceTime, observed, original, text, reply, replyPart, media sql.NullString
	var invalid int
	err = txn.QueryRowContext(ctx, `SELECT
 CASE WHEN (observed_at IS NOT NULL AND (typeof(observed_at)!='text' OR length(CAST(observed_at AS BLOB))>64))
 OR (original_message_at IS NOT NULL AND (typeof(original_message_at)!='text' OR length(CAST(original_message_at AS BLOB))>64))
 OR (reply_to_part_id IS NOT NULL AND (typeof(reply_to_part_id)!='text' OR length(CAST(reply_to_part_id AS BLOB))>256)) THEN 1 ELSE 0 END,
 CASE WHEN typeof(sender_id)='text' AND length(CAST(sender_id AS BLOB)) BETWEEN 1 AND 256 THEN sender_id END,
 CASE WHEN typeof(source_time)='text' AND length(CAST(source_time AS BLOB))<=64 THEN source_time END,
 CASE WHEN typeof(observed_at)='text' AND length(CAST(observed_at AS BLOB))<=64 THEN observed_at END,
 CASE WHEN typeof(original_message_at)='text' AND length(CAST(original_message_at AS BLOB))<=64 THEN original_message_at END,
 CASE WHEN typeof(text)='text' AND length(CAST(text AS BLOB))<=32000 THEN text END,
 CASE WHEN typeof(reply_to_id)='text' AND length(CAST(reply_to_id AS BLOB))<=256 THEN reply_to_id END,
 CASE WHEN reply_to_part_id IS NULL OR (typeof(reply_to_part_id)='text' AND length(CAST(reply_to_part_id AS BLOB))<=256) THEN reply_to_part_id END,
 CASE WHEN typeof(media_handle)='text' AND length(CAST(media_handle AS BLOB))<=256 THEN media_handle END
 FROM local_event WHERE sequence=? AND event_id=? AND network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=? AND part_id=? AND revision_id=?`,
		member.Sequence, member.EventID, member.Network, member.AccountID, member.PortalID, member.ReceiverID, member.MessageID, *member.PartID, *member.RevisionID).Scan(
		&invalid, &sender, &sourceTime, &observed, &original, &text, &reply, &replyPart, &media)
	if err != nil {
		return result, "", err
	}
	if invalid != 0 || !sender.Valid || !sourceTime.Valid || !text.Valid || !reply.Valid || !media.Valid ||
		!preparationText(sender.String, 256) || !utf8.ValidString(text.String) || strings.ContainsRune(text.String, '\x00') ||
		!canonicalUploadInstant(sourceTime.String) || (observed.Valid && !canonicalUploadInstant(observed.String)) {
		return result, "deferred_invalid", nil
	}
	if !original.Valid || original.String != sourceTime.String || !canonicalUploadInstant(original.String) {
		return result, "deferred_provenance", nil
	}
	if media.String != "" || (replyPart.Valid && (!utf8.ValidString(replyPart.String) || strings.ContainsRune(replyPart.String, '\x00'))) ||
		(reply.String == "" && replyPart.Valid) {
		return result, "deferred_variant", nil
	}
	chat := paidUploadChat{"whatsapp", scope.AccountID, scope.PortalID}
	var observedAt *string
	if observed.Valid {
		observedAt = &observed.String
	}
	result = paidUploadObservation{Kind: "message", Sequence: strconv.FormatInt(member.Sequence, 10), EventID: member.EventID,
		ObservedAt: observedAt, Source: paidUploadSource{chat, member.MessageID, member.PartID}, SenderID: sender.String,
		SourceTimestamp: sourceTime.String, OriginalMessageAt: &original.String, Text: text.String}
	if reply.String != "" {
		if !preparationText(reply.String, 256) {
			return paidUploadObservation{}, "deferred_variant", nil
		}
		var part *string
		if replyPart.Valid {
			part = &replyPart.String
		}
		result.ReplyTo = &paidUploadSource{chat, reply.String, part}
	}
	return result, "eligible", nil
}

func (store *Store) ReadPaidChatUpload(ctx context.Context, txn *sql.Tx, scope PaidPreparationScope, generation string, windowID, subsetAfter int64, transport PaidUploadTransport) (PaidUpload, error) {
	result := PaidUpload{Kind: "empty", SubsetAfter: subsetAfter, EncoderVersion: 1}
	if txn == nil || scope.Validate() != nil || transport.Validate() != nil || scope.ConnectionID != store.connectionID ||
		!uploadWindowHex(generation, 48) || windowID <= 0 || subsetAfter < 0 {
		return result, ErrPaidPreparation
	}
	epoch, err := store.ReadWhatsAppPreparationEpoch(ctx, txn, scope.AccountID)
	if err != nil || epoch != scope.LinkEpoch {
		return result, ErrPaidPreparation
	}
	result.ScopeID, err = readPaidPreparationScope(ctx, txn, scope)
	if err != nil {
		return result, err
	}
	prepared, err := verifyPreparationWindow(ctx, txn, scope, result.ScopeID, windowID)
	if err != nil {
		return result, err
	}
	result.Window = prepared.Window
	if subsetAfter < result.Window.AfterSequence || subsetAfter >= result.Window.ThroughSequence {
		return result, ErrPaidPreparation
	}
	var priorID, priorDigest, priorState string
	var priorThrough, priorBytes, priorCount int64
	err = txn.QueryRowContext(ctx, `SELECT batch_id,body_sha256,state,subset_through,body_bytes,observation_count FROM local_paid_upload_batch
 WHERE scope_id=? AND window_id=? AND subset_after=? AND encoder_version=1 AND connection_generation=? AND session_id=? AND reservation_id=? AND worker_fence=? AND lease_id=? AND lease_generation=?`,
		result.ScopeID, windowID, subsetAfter, generation, transport.SessionID, transport.ReservationID, transport.WorkerFence, transport.LeaseID, transport.LeaseGeneration).Scan(
		&priorID, &priorDigest, &priorState, &priorThrough, &priorBytes, &priorCount)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return result, err
	}
	hasPrior := err == nil
	if hasPrior {
		var accepted bool
		if err := txn.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM local_paid_upload_terminal WHERE batch_id=?)`, priorID).Scan(&accepted); err != nil {
			return result, err
		}
		if accepted {
			return result, nil
		}
	}
	var coverage paidReceiptCoverage
	if !hasPrior {
		coverage, err = store.readPaidReceiptCoverage(ctx, txn, scope, result.ScopeID, prepared)
		if err != nil {
			return result, err
		}
		continuation := coverage.continuation
		if continuation.Kind == "blocked" {
			result.Kind, result.Reason = "saved_upload_unresolved", continuation.Reason
			return result, nil
		}
		if continuation.Kind != "ready" || continuation.SubsetAfter != subsetAfter {
			return result, ErrPaidPreparation
		}
		var count int64
		if err := txn.QueryRowContext(ctx, `SELECT count(*) FROM local_paid_upload_batch WHERE reservation_id=?`, transport.ReservationID).Scan(&count); err != nil {
			return result, err
		}
		if count >= 64 {
			result.Kind = "attempts_exhausted"
			return result, nil
		}
	}
	body := paidUploadBody{Version: 2, ConnectionID: scope.ConnectionID, ConnectionGeneration: generation,
		Chat: paidUploadChat{"whatsapp", scope.AccountID, scope.PortalID}, After: strconv.FormatInt(subsetAfter, 10), Observations: make([]paidUploadObservation, 0, 100)}
	selected := make([]UploadWindowMember, 0, 100)
	var encoded []byte
	saturated := false
	for _, member := range prepared.members {
		observation, disposition, err := readPaidUploadObservation(ctx, txn, scope, member)
		if err != nil {
			return result, err
		}
		if _, err = txn.ExecContext(ctx, `UPDATE local_paid_prep_member SET upload_disposition=? WHERE scope_id=? AND window_id=? AND sequence=? AND kind=? AND event_id=?`,
			disposition, result.ScopeID, windowID, member.Sequence, member.Kind, member.EventID); err != nil {
			return result, err
		}
		if disposition != "eligible" {
			result.Deferred++
			continue
		}
		if member.Sequence <= subsetAfter {
			continue
		}
		if saturated || (hasPrior && member.Sequence > priorThrough) ||
			(!hasPrior && len(selected) >= maxNewPaidUploadObservations) {
			result.Pending++
			continue
		}
		body.Observations = append(body.Observations, observation)
		body.Through = observation.Sequence
		candidate, err := json.Marshal(body)
		if err != nil {
			return result, err
		}
		if len(candidate) > MaxPaidUploadBytes {
			body.Observations = body.Observations[:len(body.Observations)-1]
			saturated = true
			result.Pending++
			continue
		}
		encoded = candidate
		selected = append(selected, member)
		result.SubsetThrough = member.Sequence
	}
	digest := sha256.Sum256(encoded)
	result.BodySHA256 = hex.EncodeToString(digest[:])
	result.BodyBytes = int64(len(encoded))
	result.ObservationCount = int64(len(selected))
	if hasPrior {
		result.BatchID = priorID
		matches := priorState != "unreplayable" && priorThrough == result.SubsetThrough && priorDigest == result.BodySHA256 && priorBytes == result.BodyBytes && priorCount == result.ObservationCount
		rows, err := txn.QueryContext(ctx, `SELECT sequence,kind,event_id FROM local_paid_upload_member WHERE batch_id=? ORDER BY sequence LIMIT 101`, priorID)
		if err != nil {
			return result, err
		}
		index := 0
		for rows.Next() {
			var seq int64
			var kind, eventID string
			if rows.Scan(&seq, &kind, &eventID) != nil || index >= len(selected) || selected[index].Sequence != seq || selected[index].Kind != kind || selected[index].EventID != eventID {
				matches = false
			}
			index++
		}
		rowErr := rows.Err()
		rows.Close()
		if rowErr != nil {
			return result, rowErr
		}
		if index != len(selected) {
			matches = false
		}
		if !matches {
			_, err = txn.ExecContext(ctx, `UPDATE local_paid_upload_batch SET state='unreplayable' WHERE batch_id=?`, priorID)
			result.Kind, result.Reason, result.BodySHA256 = "unreplayable", "source_changed", priorDigest
			result.BodyJSON = ""
			return result, err
		}
	} else {
		if len(selected) == 0 {
			for _, interval := range coverage.intervals {
				if interval.accepted && interval.through > subsetAfter {
					return result, ErrPaidPreparation
				}
			}
			if reason := coverage.blockingReason(subsetAfter, result.Window.ThroughSequence); reason != "" {
				result.Kind, result.Reason, result.BodySHA256 = "saved_upload_unresolved", reason, ""
				return result, nil
			}
			result.BodySHA256 = ""
			return result, nil
		}
		for _, member := range selected {
			if coverage.accepted[member.Sequence] {
				return result, ErrPaidPreparation
			}
		}
		if reason := coverage.blockingReason(subsetAfter, result.SubsetThrough); reason != "" {
			result.Kind, result.Reason, result.BodySHA256 = "saved_upload_unresolved", reason, ""
			result.BodyBytes, result.ObservationCount, result.SubsetThrough = 0, 0, 0
			return result, nil
		}
		var random [32]byte
		if _, err := rand.Read(random[:]); err != nil {
			return result, err
		}
		result.BatchID = hex.EncodeToString(random[:])
		_, err = txn.ExecContext(ctx, `INSERT INTO local_paid_upload_batch
   (batch_id,scope_id,window_id,subset_after,subset_through,encoder_version,connection_generation,session_id,reservation_id,worker_fence,lease_id,lease_generation,body_sha256,body_bytes,observation_count,state)
   VALUES(?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,'pending')`, result.BatchID, result.ScopeID, windowID, subsetAfter, result.SubsetThrough, generation,
			transport.SessionID, transport.ReservationID, transport.WorkerFence, transport.LeaseID, transport.LeaseGeneration, result.BodySHA256, result.BodyBytes, result.ObservationCount)
		if err != nil {
			return result, err
		}
		for _, member := range selected {
			if _, err = txn.ExecContext(ctx, `INSERT INTO local_paid_upload_member(batch_id,sequence,kind,event_id) VALUES(?,?,?,?)`,
				result.BatchID, member.Sequence, member.Kind, member.EventID); err != nil {
				return result, err
			}
		}
	}
	result.Kind, result.BodyJSON = "ready", string(encoded)
	return result, nil
}

func (store *Store) RecordPaidChatUploadResult(ctx context.Context, txn *sql.Tx, scope PaidPreparationScope, generation, batchID, bodySHA256 string, transport PaidUploadTransport, kind string) error {
	if txn == nil || scope.Validate() != nil || transport.Validate() != nil || scope.ConnectionID != store.connectionID ||
		!uploadWindowHex(generation, 48) || !uploadWindowHex(batchID, 64) || !uploadWindowHex(bodySHA256, 64) || (kind != "received" && kind != "unreplayable") {
		return ErrPaidPreparation
	}
	epoch, err := store.ReadWhatsAppPreparationEpoch(ctx, txn, scope.AccountID)
	if err != nil || epoch != scope.LinkEpoch {
		return ErrPaidPreparation
	}
	scopeID, err := readPaidPreparationScope(ctx, txn, scope)
	if err != nil {
		return err
	}
	updated, err := txn.ExecContext(ctx, `UPDATE local_paid_upload_batch SET state=? WHERE batch_id=? AND scope_id=? AND body_sha256=?
 AND connection_generation=? AND session_id=? AND reservation_id=? AND worker_fence=? AND lease_id=? AND lease_generation=? AND state IN ('pending','received',?)`,
		kind, batchID, scopeID, bodySHA256, generation, transport.SessionID, transport.ReservationID, transport.WorkerFence, transport.LeaseID, transport.LeaseGeneration, kind)
	if err != nil {
		return err
	}
	count, err := updated.RowsAffected()
	if err != nil || count != 1 {
		return errors.New("paid upload result no longer matches")
	}
	return nil
}
