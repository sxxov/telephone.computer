package localmatrix

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"time"
)

type PaidChatTerminalLookup struct {
	RegistrationID       string `json:"registrationId"`
	SourceLinkID         string `json:"sourceLinkId"`
	OwnerConnectionID    string `json:"ownerConnectionId"`
	LocalConnectionID    string `json:"localConnectionId"`
	ConnectionGeneration string `json:"connectionGeneration"`
	LinkEpoch            string `json:"linkEpoch"`
	BatchID              string `json:"batchId"`
	WindowID             string `json:"windowId"`
	WindowIdentityDigest string `json:"windowIdentityDigest"`
	BodySHA256           string `json:"bodySha256"`
}

type PaidChatTerminal struct {
	Version          int    `json:"version"`
	Kind             string `json:"kind"`
	Disposition      string `json:"disposition"`
	HistoryCoverage  string `json:"historyCoverage"`
	LookupDigest     string `json:"lookupDigest"`
	BindingDigest    string `json:"bindingDigest"`
	ObservationCount int64  `json:"observationCount"`
	MemberDigest     string `json:"memberDigest"`
	CandidateID      string `json:"candidateId"`
	CandidateDigest  string `json:"candidateDigest"`
	AcceptanceID     string `json:"acceptanceId"`
	AcceptanceDigest string `json:"acceptanceDigest"`
	AcceptedAt       string `json:"acceptedAt"`
}

func (lookup PaidChatTerminalLookup) Validate() error {
	for _, value := range []string{lookup.RegistrationID, lookup.SourceLinkID, lookup.OwnerConnectionID} {
		if !preparationText(value, 1024) {
			return ErrPaidPreparation
		}
	}
	for _, value := range []string{lookup.LocalConnectionID, lookup.ConnectionGeneration, lookup.LinkEpoch} {
		if !uploadWindowHex(value, 48) {
			return ErrPaidPreparation
		}
	}
	for _, value := range []string{lookup.BatchID, lookup.WindowIdentityDigest, lookup.BodySHA256} {
		if !uploadWindowHex(value, 64) {
			return ErrPaidPreparation
		}
	}
	window, err := strconv.ParseInt(lookup.WindowID, 10, 64)
	if err != nil || window <= 0 || strconv.FormatInt(window, 10) != lookup.WindowID {
		return ErrPaidPreparation
	}
	return nil
}

func (terminal PaidChatTerminal) Validate() error {
	if terminal.Version != 1 || terminal.Kind != "committed" || terminal.Disposition != "complete_for_job" ||
		terminal.HistoryCoverage != "local_partial" || terminal.ObservationCount < 1 || terminal.ObservationCount > 100 {
		return ErrPaidPreparation
	}
	for _, value := range []string{terminal.LookupDigest, terminal.BindingDigest, terminal.MemberDigest,
		terminal.CandidateID, terminal.CandidateDigest, terminal.AcceptanceID, terminal.AcceptanceDigest} {
		if !uploadWindowHex(value, 64) {
			return ErrPaidPreparation
		}
	}
	accepted, err := time.Parse(time.RFC3339Nano, terminal.AcceptedAt)
	if err != nil || accepted.UTC().Format("2006-01-02T15:04:05.000Z") != terminal.AcceptedAt {
		return ErrPaidPreparation
	}
	return nil
}

func terminalLookupBinding(lookup PaidChatTerminalLookup) ([]byte, error) {
	if lookup.Validate() != nil {
		return nil, ErrPaidPreparation
	}
	return encodeTerminalFields(terminalLookupDomain, []string{lookup.RegistrationID, lookup.SourceLinkID,
		lookup.OwnerConnectionID, lookup.LocalConnectionID, lookup.ConnectionGeneration, lookup.LinkEpoch,
		lookup.BatchID, lookup.WindowID, lookup.WindowIdentityDigest, lookup.BodySHA256})
}

type savedTerminalBatch struct {
	scope                                                                                                         PaidPreparationScope
	scopeID, windowID, subsetAfter, subsetThrough, encoderVersion, workerFence, leaseGeneration, bodyBytes, count int64
	generation, sessionID, reservationID, leaseID, bodySHA256                                                     string
}

func (store *Store) readTerminalBatch(ctx context.Context, txn *sql.Tx, origin, actor, batchID string) (savedTerminalBatch, error) {
	saved := savedTerminalBatch{scope: PaidPreparationScope{Version: 1}}
	err := txn.QueryRowContext(ctx, `SELECT scope.scope_id,scope.control_origin,scope.actor_id,scope.installation_id,
 scope.registration_id,scope.source_link_id,scope.owner_connection_id,scope.local_connection_id,
 scope.network,scope.account_id,scope.link_epoch,scope.group_id,scope.portal_id,scope.group_access_revision,
 scope.selection_revision,scope.selection_mode,scope.assignment_id,scope.assignment_epoch,
 batch.window_id,batch.subset_after,batch.subset_through,batch.encoder_version,batch.connection_generation,
 batch.session_id,batch.reservation_id,batch.worker_fence,batch.lease_id,batch.lease_generation,
 batch.body_sha256,batch.body_bytes,batch.observation_count
 FROM local_paid_upload_batch AS batch JOIN local_paid_prep_scope AS scope ON scope.scope_id=batch.scope_id
 WHERE batch.batch_id=? AND scope.control_origin=? AND scope.actor_id=? AND scope.local_connection_id=?`,
		batchID, origin, actor, store.connectionID).Scan(&saved.scopeID, &saved.scope.ControlOrigin, &saved.scope.ActorID,
		&saved.scope.InstallationID, &saved.scope.RegistrationID, &saved.scope.SourceLinkID, &saved.scope.OwnerConnectionID,
		&saved.scope.ConnectionID, &saved.scope.Network, &saved.scope.AccountID, &saved.scope.LinkEpoch, &saved.scope.GroupID,
		&saved.scope.PortalID, &saved.scope.AccessRevision, &saved.scope.RuleRevision, &saved.scope.SelectionMode,
		&saved.scope.AssignmentID, &saved.scope.AssignmentEpoch, &saved.windowID, &saved.subsetAfter, &saved.subsetThrough,
		&saved.encoderVersion, &saved.generation, &saved.sessionID, &saved.reservationID, &saved.workerFence, &saved.leaseID,
		&saved.leaseGeneration, &saved.bodySHA256, &saved.bodyBytes, &saved.count)
	if err != nil || saved.scope.Validate() != nil || saved.scopeID <= 0 || saved.windowID <= 0 || saved.subsetAfter < 0 ||
		saved.subsetThrough <= saved.subsetAfter || saved.encoderVersion != 1 || saved.count < 1 || saved.count > 100 ||
		saved.bodyBytes < 1 || saved.bodyBytes > MaxPaidUploadBytes || !uploadWindowHex(saved.generation, 48) ||
		!uploadWindowHex(saved.bodySHA256, 64) {
		return saved, ErrPaidPreparation
	}
	for _, value := range []string{saved.sessionID, saved.reservationID, saved.leaseID} {
		if !preparationText(value, 1024) {
			return saved, ErrPaidPreparation
		}
	}
	if saved.workerFence <= 0 || saved.workerFence > 9007199254740991 || saved.leaseGeneration < 0 || saved.leaseGeneration > 9007199254740991 {
		return saved, ErrPaidPreparation
	}
	return saved, nil
}

func terminalUploadBinding(saved savedTerminalBatch, window UploadWindow, batchID string) ([]byte, error) {
	scope := saved.scope
	integer := func(value int64) string { return strconv.FormatInt(value, 10) }
	return encodeTerminalFields(terminalBindingDomain, []string{scope.ActorID, saved.sessionID, scope.RegistrationID,
		scope.SourceLinkID, scope.OwnerConnectionID, scope.ConnectionID, saved.generation, scope.LinkEpoch, scope.GroupID,
		scope.Network, scope.AccountID, "0", "", scope.PortalID, integer(scope.AccessRevision), integer(scope.RuleRevision),
		scope.AssignmentID, integer(scope.AssignmentEpoch), integer(saved.scopeID), batchID, integer(saved.windowID),
		integer(window.AfterSequence), integer(window.ThroughSequence), window.IdentityDigest, integer(saved.subsetAfter),
		integer(saved.subsetThrough), integer(saved.encoderVersion), saved.bodySHA256, integer(saved.bodyBytes), integer(saved.count),
		saved.reservationID, integer(saved.workerFence), saved.leaseID, integer(saved.leaseGeneration)})
}

func terminalMemberBinding(members []UploadWindowMember) ([]byte, error) {
	if len(members) < 1 || len(members) > 100 {
		return nil, ErrPaidPreparation
	}
	fields := make([]string, 0, 1+14*len(members))
	fields = append(fields, strconv.Itoa(len(members)))
	previous := int64(0)
	events := make(map[string]bool, len(members))
	for ordinal, member := range members {
		if member.Kind != "event" || member.Sequence <= previous || events[member.EventID] ||
			!preparationText(member.EventID, 256) || !preparationText(member.MessageID, 256) || member.ReceiverID != member.AccountID ||
			member.PartID == nil || member.RevisionID == nil || (*member.RevisionID != "" && *member.RevisionID != "0") {
			return nil, ErrPaidPreparation
		}
		previous = member.Sequence
		events[member.EventID] = true
		fields = append(fields, strconv.Itoa(ordinal), strconv.FormatInt(member.Sequence, 10), "message", member.EventID,
			member.Network, member.AccountID, "0", "", member.PortalID, member.MessageID, "1", *member.PartID, "0", "")
	}
	return encodeTerminalFields(terminalMembersDomain, fields)
}

type terminalEvidence struct {
	lookup                                      PaidChatTerminalLookup
	members                                     []UploadWindowMember
	lookupBinding, uploadBinding, memberBinding []byte
}

// Validate retained identity evidence without rebuilding current source bodies.
func readTerminalEvidence(ctx context.Context, txn *sql.Tx, saved savedTerminalBatch, prepared PaidPreparationWindow, batchID string) (terminalEvidence, error) {
	window := prepared.Window
	if saved.subsetAfter < window.AfterSequence || saved.subsetThrough > window.ThroughSequence {
		return terminalEvidence{}, ErrPaidPreparation
	}
	lookup := PaidChatTerminalLookup{RegistrationID: saved.scope.RegistrationID, SourceLinkID: saved.scope.SourceLinkID,
		OwnerConnectionID: saved.scope.OwnerConnectionID, LocalConnectionID: saved.scope.ConnectionID,
		ConnectionGeneration: saved.generation, LinkEpoch: saved.scope.LinkEpoch, BatchID: batchID,
		WindowID: strconv.FormatInt(saved.windowID, 10), WindowIdentityDigest: window.IdentityDigest, BodySHA256: saved.bodySHA256}
	rows, err := txn.QueryContext(ctx, `SELECT sequence,kind,event_id FROM local_paid_upload_member WHERE batch_id=? ORDER BY sequence LIMIT 101`, batchID)
	if err != nil {
		return terminalEvidence{}, err
	}
	members := make([]UploadWindowMember, 0, saved.count)
	for rows.Next() {
		var sequence int64
		var kind, eventID string
		if err = rows.Scan(&sequence, &kind, &eventID); err != nil {
			break
		}
		found := false
		for _, member := range prepared.members {
			if member.Sequence == sequence && member.Kind == kind && member.EventID == eventID {
				if member.Sequence <= saved.subsetAfter || member.Sequence > saved.subsetThrough || preparationDisposition(saved.scope, member) != "selected_candidate" {
					err = ErrPaidPreparation
					break
				}
				members = append(members, member)
				found = true
				break
			}
		}
		if !found || err != nil {
			err = ErrPaidPreparation
			break
		}
	}
	if err == nil {
		err = rows.Err()
	}
	closeErr := rows.Close()
	if err != nil || closeErr != nil || int64(len(members)) != saved.count || members[len(members)-1].Sequence != saved.subsetThrough {
		return terminalEvidence{}, ErrPaidPreparation
	}
	lookupBytes, err := terminalLookupBinding(lookup)
	if err != nil {
		return terminalEvidence{}, err
	}
	bindingBytes, err := terminalUploadBinding(saved, window, batchID)
	if err != nil {
		return terminalEvidence{}, err
	}
	memberBytes, err := terminalMemberBinding(members)
	if err != nil {
		return terminalEvidence{}, err
	}
	return terminalEvidence{lookup, members, lookupBytes, bindingBytes, memberBytes}, nil
}

func validateTerminalEvidence(terminal PaidChatTerminal, saved savedTerminalBatch, evidence terminalEvidence) error {
	if terminal.Validate() != nil || terminal.ObservationCount != saved.count {
		return ErrPaidPreparation
	}
	digest := func(value []byte) string { hash := sha256.Sum256(value); return hex.EncodeToString(hash[:]) }
	if digest(evidence.lookupBinding) != terminal.LookupDigest || digest(evidence.uploadBinding) != terminal.BindingDigest || digest(evidence.memberBinding) != terminal.MemberDigest {
		return ErrPaidPreparation
	}
	return nil
}

// A historical acceptance checks saved identities only. Scrubbed source content
// is never re-exported, and current transport generation does not rewrite it.
func (store *Store) RecordPaidChatTerminal(ctx context.Context, txn *sql.Tx, controlOrigin, actorID, installationID string,
	lookup PaidChatTerminalLookup, terminal PaidChatTerminal) (string, error) {
	if txn == nil || lookup.Validate() != nil || terminal.Validate() != nil {
		return "", ErrPaidPreparation
	}
	saved, err := store.readTerminalBatch(ctx, txn, controlOrigin, actorID, lookup.BatchID)
	if err != nil {
		return "", err
	}
	if !preparationText(installationID, 1024) || saved.scope.InstallationID != installationID {
		return "", ErrPaidPreparation
	}
	prepared, err := verifyPreparationWindow(ctx, txn, saved.scope, saved.scopeID, saved.windowID)
	if err != nil {
		return "", err
	}
	evidence, err := readTerminalEvidence(ctx, txn, saved, prepared, lookup.BatchID)
	if err != nil || lookup != evidence.lookup || validateTerminalEvidence(terminal, saved, evidence) != nil {
		return "", ErrPaidPreparation
	}
	lookupBytes, bindingBytes, memberBytes := evidence.lookupBinding, evidence.uploadBinding, evidence.memberBinding
	encoded, err := json.Marshal(terminal)
	if err != nil || len(encoded) > 4096 {
		return "", ErrPaidPreparation
	}
	var oldLookup, oldBinding, oldMembers []byte
	var oldPayload, oldID, oldDigest string
	err = txn.QueryRowContext(ctx, `SELECT lookup_binding,upload_binding,member_binding,terminal_payload,acceptance_id,acceptance_digest FROM local_paid_upload_terminal WHERE batch_id=?`, lookup.BatchID).
		Scan(&oldLookup, &oldBinding, &oldMembers, &oldPayload, &oldID, &oldDigest)
	if err == nil {
		if !bytes.Equal(oldLookup, lookupBytes) || !bytes.Equal(oldBinding, bindingBytes) || !bytes.Equal(oldMembers, memberBytes) ||
			oldPayload != string(encoded) || oldID != terminal.AcceptanceID || oldDigest != terminal.AcceptanceDigest {
			return "", ErrPaidPreparation
		}
		return "duplicate", nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	_, err = txn.ExecContext(ctx, `INSERT INTO local_paid_upload_terminal(batch_id,lookup_binding,upload_binding,member_binding,terminal_payload,acceptance_id,acceptance_digest) VALUES(?,?,?,?,?,?,?)`,
		lookup.BatchID, lookupBytes, bindingBytes, memberBytes, string(encoded), terminal.AcceptanceID, terminal.AcceptanceDigest)
	if err != nil {
		return "", err
	}
	return "recorded", nil
}

func (store *Store) ListPendingPaidChatTerminals(ctx context.Context, txn *sql.Tx, controlOrigin, actorID, installationID, afterBatchID string, limit int) ([]PaidChatTerminalLookup, error) {
	if txn == nil || !preparationText(controlOrigin, 512) || !preparationText(actorID, 1024) || !preparationText(installationID, 1024) ||
		(afterBatchID != "" && !uploadWindowHex(afterBatchID, 64)) || limit < 1 || limit > 10 {
		return nil, ErrPaidPreparation
	}
	rows, err := txn.QueryContext(ctx, `SELECT scope.registration_id,scope.source_link_id,scope.owner_connection_id,
 scope.local_connection_id,batch.connection_generation,scope.link_epoch,batch.batch_id,CAST(batch.window_id AS TEXT),
 window.identity_digest,batch.body_sha256 FROM local_paid_upload_batch AS batch
 JOIN local_paid_prep_scope AS scope ON scope.scope_id=batch.scope_id
 JOIN local_upload_window AS window ON window.window_id=batch.window_id
 WHERE scope.control_origin=? AND scope.actor_id=? AND scope.installation_id=? AND scope.local_connection_id=? AND batch.batch_id>?
 AND NOT EXISTS(SELECT 1 FROM local_paid_upload_terminal AS terminal WHERE terminal.batch_id=batch.batch_id)
 ORDER BY batch.batch_id LIMIT ?`, controlOrigin, actorID, installationID, store.connectionID, afterBatchID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	results := make([]PaidChatTerminalLookup, 0, limit)
	for rows.Next() {
		var lookup PaidChatTerminalLookup
		if err = rows.Scan(&lookup.RegistrationID, &lookup.SourceLinkID, &lookup.OwnerConnectionID, &lookup.LocalConnectionID,
			&lookup.ConnectionGeneration, &lookup.LinkEpoch, &lookup.BatchID, &lookup.WindowID, &lookup.WindowIdentityDigest, &lookup.BodySHA256); err != nil {
			return nil, err
		}
		if lookup.Validate() != nil {
			return nil, ErrPaidPreparation
		}
		results = append(results, lookup)
	}
	return results, rows.Err()
}
