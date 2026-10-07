package localmatrix

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	sqlite3 "github.com/mattn/go-sqlite3"
)

const paidContinuationGeneration = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

func seedPaidContinuationReceipt(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, prepared PaidPreparation, subsetAfter int64, memberCount int, transport PaidUploadTransport, state string) legacyPaidUploadSeed {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	seed, err := seedLegacyPaidChatUpload(t, fixture.ctx, txn, fixture.store, scope, paidContinuationGeneration, prepared.Window.Window.ID, subsetAfter, memberCount, transport)
	if err != nil {
		_ = txn.Rollback()
		t.Fatalf("seed canonical frozen batch: %v", err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	if state == "pending" {
		return seed
	}
	if err := recordPaidChatUploadResult(t, fixture, scope, seed.BatchID, seed.BodySHA256, transport, state); err != nil {
		t.Fatalf("record upload state %q: %v", state, err)
	}
	if state != "received" {
		return seed
	}
	lookup := PaidChatTerminalLookup{
		RegistrationID: scope.RegistrationID, SourceLinkID: scope.SourceLinkID, OwnerConnectionID: scope.OwnerConnectionID,
		LocalConnectionID: scope.ConnectionID, ConnectionGeneration: paidContinuationGeneration, LinkEpoch: scope.LinkEpoch,
		BatchID: seed.BatchID, WindowID: fmt.Sprint(prepared.Window.Window.ID),
		WindowIdentityDigest: prepared.Window.Window.IdentityDigest, BodySHA256: seed.BodySHA256,
	}
	terminal := paidChatTerminalForLookup(t, fixture, scope.ControlOrigin, scope.ActorID, lookup)
	if status, err := recordPaidChatTerminal(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, lookup, terminal); err != nil || status != "recorded" {
		t.Fatalf("record canonical terminal = %q, %v", status, err)
	}
	return seed
}

func acceptPaidContinuationUpload(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, prepared PaidPreparation, subsetAfter int64, transport PaidUploadTransport) PaidUpload {
	t.Helper()
	upload, err := tryReadPaidUpload(t, fixture, scope, prepared, subsetAfter, transport)
	if err != nil {
		t.Fatal(err)
	}
	if upload.Kind != "ready" || upload.ObservationCount != 1 {
		t.Fatalf("canonical singleton upload = %+v", upload)
	}
	if err := recordPaidChatUploadResult(t, fixture, scope, upload.BatchID, upload.BodySHA256, transport, "received"); err != nil {
		t.Fatal(err)
	}
	lookup := PaidChatTerminalLookup{
		RegistrationID: scope.RegistrationID, SourceLinkID: scope.SourceLinkID, OwnerConnectionID: scope.OwnerConnectionID,
		LocalConnectionID: scope.ConnectionID, ConnectionGeneration: paidContinuationGeneration, LinkEpoch: scope.LinkEpoch,
		BatchID: upload.BatchID, WindowID: fmt.Sprint(prepared.Window.Window.ID),
		WindowIdentityDigest: prepared.Window.Window.IdentityDigest, BodySHA256: upload.BodySHA256,
	}
	terminal := paidChatTerminalForLookup(t, fixture, scope.ControlOrigin, scope.ActorID, lookup)
	if status, err := recordPaidChatTerminal(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, lookup, terminal); err != nil || status != "recorded" {
		t.Fatalf("record canonical singleton terminal = %q, %v", status, err)
	}
	return upload
}

func paidContinuationTransport(index int) PaidUploadTransport {
	transport := paidUploadTransport()
	transport.ReservationID = fmt.Sprintf("continuation-reservation-%03d", index)
	transport.LeaseID = fmt.Sprintf("continuation-lease-%03d", index)
	transport.LeaseGeneration = int64(index)
	return transport
}

func readPaidContinuation(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope) PaidPreparation {
	t.Helper()
	return commitPaidPreparation(t, fixture, scope, 0)
}

func paidMessageSequence(t *testing.T, fixture *lineageTestFixture, eventID string) int64 {
	t.Helper()
	var sequence int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT sequence FROM local_event WHERE event_id=?`, eventID).Scan(&sequence); err != nil {
		t.Fatal(err)
	}
	return sequence
}

func seedSavedUploadFixture(t *testing.T) (*lineageTestFixture, PaidPreparationScope, PaidPreparation, legacyPaidUploadSeed, PaidUploadTransport) {
	t.Helper()
	fixture, scope := openPaidPreparationFixture(t)
	addPaidUploadMessage(t, fixture, scope, "saved-first", "first original")
	addPaidUploadMessage(t, fixture, scope, "saved-second", "second original")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	transport := paidContinuationTransport(17)
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	seed, err := seedLegacyPaidChatUpload(t, fixture.ctx, txn, fixture.store, scope, paidContinuationGeneration, prepared.Window.Window.ID, 0, 2, transport)
	if err != nil {
		_ = txn.Rollback()
		t.Fatalf("seed original two-member batch: %v", err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	return fixture, scope, prepared, seed, transport
}

func readSavedUpload(t *testing.T, fixture *lineageTestFixture, controlOrigin, actorID, installationID, batchID string) (SavedPaidUpload, error) {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		return SavedPaidUpload{}, err
	}
	result, err := fixture.store.ReadSavedPaidChatUpload(fixture.ctx, txn, controlOrigin, actorID, installationID, batchID)
	if err != nil {
		_ = txn.Rollback()
		return result, err
	}
	if err := txn.Commit(); err != nil {
		return result, err
	}
	return result, nil
}

func savedUploadState(t *testing.T, fixture *lineageTestFixture, scopeID int64, windowID int64) string {
	t.Helper()
	var batchID, generation, sessionID, reservationID, leaseID, digest, state string
	var workerFence, leaseGeneration, subsetAfter, subsetThrough, bodyBytes, observationCount int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT batch_id,connection_generation,session_id,reservation_id,worker_fence,lease_id,lease_generation,subset_after,subset_through,body_sha256,body_bytes,observation_count,state
FROM local_paid_upload_batch WHERE scope_id=? AND window_id=?`, scopeID, windowID).Scan(
		&batchID, &generation, &sessionID, &reservationID, &workerFence, &leaseID, &leaseGeneration, &subsetAfter, &subsetThrough, &digest, &bodyBytes, &observationCount, &state); err != nil {
		t.Fatal(err)
	}
	rows, err := fixture.db.QueryContext(fixture.ctx, `SELECT sequence,kind,event_id FROM local_paid_upload_member WHERE batch_id=? ORDER BY sequence`, batchID)
	if err != nil {
		t.Fatal(err)
	}
	var members []string
	for rows.Next() {
		var sequence int64
		var kind, eventID string
		if err := rows.Scan(&sequence, &kind, &eventID); err != nil {
			_ = rows.Close()
			t.Fatal(err)
		}
		members = append(members, fmt.Sprintf("%d:%s:%s", sequence, kind, eventID))
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	var cursor, terminalCount int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT cursor_sequence FROM local_paid_prep_scope WHERE scope_id=?`, scopeID).Scan(&cursor); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_upload_terminal WHERE batch_id=?`, batchID).Scan(&terminalCount); err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("%s|%s|%s|%s|%d|%s|%d|%d|%d|%s|%d|%d|%s|%d|%d", batchID, generation, sessionID, reservationID, workerFence, leaseID, leaseGeneration, subsetAfter, subsetThrough, digest, bodyBytes, observationCount, state, cursor, terminalCount) + fmt.Sprint(members)
}

func requireContinuation(t *testing.T, result PaidPreparation, kind string, after int64, reason string, unresolved bool) {
	t.Helper()
	if result.Continuation == nil || result.Continuation.Kind != kind || result.Continuation.SubsetAfter != after ||
		result.Continuation.Reason != reason || result.Continuation.UnresolvedReceipts != unresolved {
		t.Fatalf("continuation=%+v; want kind=%q after=%d reason=%q unresolved=%t", result.Continuation, kind, after, reason, unresolved)
	}
}

func TestPaidPreparationContinuationUnionsExactOverlappingAckMembers(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	var sequences []int64
	for index := 0; index < 3; index++ {
		eventID := addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("overlap-%d", index), "eligible")
		sequences = append(sequences, paidMessageSequence(t, fixture, eventID))
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(1), "received")
	seedPaidContinuationReceipt(t, fixture, scope, prepared, sequences[0], 2, paidContinuationTransport(2), "received")
	result := readPaidContinuation(t, fixture, scope)
	requireContinuation(t, result, "complete", sequences[2], "", false)
}

func TestPaidPreparationContinuationStopsAtDisjointAckGapAndRejectsSkippedCursor(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	var sequences []int64
	for index := 0; index < 5; index++ {
		eventID := addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("gap-%d", index), "eligible")
		sequences = append(sequences, paidMessageSequence(t, fixture, eventID))
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(1), "received")
	seedPaidContinuationReceipt(t, fixture, scope, prepared, sequences[2], 2, paidContinuationTransport(2), "received")
	result := readPaidContinuation(t, fixture, scope)
	requireContinuation(t, result, "ready", sequences[1], "", false)
	before := paidBatchCount(t, fixture, prepared.ScopeID, prepared.Window.Window.ID)
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	transport := paidContinuationTransport(3)
	_, err = fixture.store.ReadPaidChatUpload(fixture.ctx, txn, scope, paidContinuationGeneration, prepared.Window.Window.ID, sequences[2], transport)
	_ = txn.Rollback()
	if !errors.Is(err, ErrPaidPreparation) {
		t.Fatalf("new batch skipped acknowledged gap: err=%v, want ErrPaidPreparation", err)
	}
	if after := paidBatchCount(t, fixture, prepared.ScopeID, prepared.Window.Window.ID); after != before {
		t.Fatalf("skipped cursor created another obligation: batches %d -> %d", before, after)
	}
}

func TestPaidPreparationContinuationBlocksNewEligibilityInsideAcceptedInterval(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	first := addPaidUploadMessage(t, fixture, scope, "hole-first", "eligible first")
	hole := lineageTestMessage(scope.AccountID, "hole-deferred")
	hole.PortalID = scope.PortalID
	holeID, err := fixture.store.SaveInbound(fixture.ctx, hole)
	if err != nil {
		t.Fatal(err)
	}
	last := addPaidUploadMessage(t, fixture, scope, "hole-last", "eligible last")
	firstSequence, holeSequence, lastSequence := paidMessageSequence(t, fixture, first), paidMessageSequence(t, fixture, holeID), paidMessageSequence(t, fixture, last)
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(1), "received")
	hole.OriginalMessageAt = &hole.SourceTime
	if _, err := fixture.store.SaveInbound(fixture.ctx, hole); err != nil {
		t.Fatalf("make formerly deferred source eligible: %v", err)
	}
	result := readPaidContinuation(t, fixture, scope)
	if result.Continuation == nil || result.Continuation.Kind != "blocked" || result.Continuation.Reason != "source_changed" ||
		result.Continuation.SubsetAfter != firstSequence || result.Continuation.UnresolvedReceipts {
		t.Fatalf("newly eligible accepted-interval hole was skipped or made pending: %+v", result.Continuation)
	}
	if lastSequence <= holeSequence {
		t.Fatalf("fixture order does not place the accepted later member after the provenance hole: %d <= %d", lastSequence, holeSequence)
	}
}

func TestPaidPreparationContinuationBlocksCrossingPendingAndUnreplayableReceipts(t *testing.T) {
	t.Run("later pending interval crossing uncovered cursor", func(t *testing.T) {
		fixture, scope := openPaidPreparationFixture(t)
		var sequences []int64
		for index := 0; index < 3; index++ {
			eventID := addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("pending-%d", index), "eligible")
			sequences = append(sequences, paidMessageSequence(t, fixture, eventID))
		}
		prepared := commitPaidPreparation(t, fixture, scope, 0)
		seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(1), "received")
		seedPaidContinuationReceipt(t, fixture, scope, prepared, sequences[0], 2, paidContinuationTransport(2), "pending")
		result := readPaidContinuation(t, fixture, scope)
		requireContinuation(t, result, "blocked", sequences[1], "pending_receipt", true)
	})

	t.Run("unreplayable takes precedence over pending", func(t *testing.T) {
		fixture, scope := openPaidPreparationFixture(t)
		for index := 0; index < 3; index++ {
			addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("precedence-%d", index), "eligible")
		}
		prepared := commitPaidPreparation(t, fixture, scope, 0)
		seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(1), "pending")
		seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(2), "unreplayable")
		result := readPaidContinuation(t, fixture, scope)
		requireContinuation(t, result, "blocked", 0, "source_changed", true)
	})
}

func TestPaidPreparationContinuationKeepsDeferredOnlyTailReadyUntilFreshEmptyUpload(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	addPaidUploadMessage(t, fixture, scope, "deferred-tail-first", "eligible")
	second := addPaidUploadMessage(t, fixture, scope, "deferred-tail-second", "eligible")
	deferred := lineageTestMessage(scope.AccountID, "deferred-tail-only")
	deferred.PortalID = scope.PortalID
	if _, err := fixture.store.SaveInbound(fixture.ctx, deferred); err != nil {
		t.Fatal(err)
	}
	secondSequence := paidMessageSequence(t, fixture, second)
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(1), "received")
	result := readPaidContinuation(t, fixture, scope)
	requireContinuation(t, result, "ready", secondSequence, "", false)
	empty := readPaidUpload(t, fixture, scope, result, secondSequence, paidContinuationTransport(2))
	if empty.Kind != "empty" || empty.ObservationCount != 0 || empty.Pending != 0 || empty.Deferred != 1 {
		t.Fatalf("fresh read of deferred-only tail = %+v", empty)
	}
	requireContinuation(t, readPaidContinuation(t, fixture, scope), "ready", secondSequence, "", false)
}

func TestPaidPreparationContinuationRechecksDeferredTailBeforeOpeningNextWindow(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	for index := 0; index < MaxPageEvents-1; index++ {
		addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("advance-race-%d", index), "eligible")
	}
	deferred := lineageTestMessage(scope.AccountID, "advance-race-deferred")
	deferred.PortalID = scope.PortalID
	deferredID, err := fixture.store.SaveInbound(fixture.ctx, deferred)
	if err != nil {
		t.Fatal(err)
	}
	addPaidUploadMessage(t, fixture, scope, "advance-race-next-window", "eligible")
	deferredSequence := paidMessageSequence(t, fixture, deferredID)
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	if prepared.Window.Window.MemberCount != MaxPageEvents || prepared.Window.Window.ThroughSequence < deferredSequence {
		t.Fatalf("first frozen window does not end at deferred member: %+v; deferred sequence %d", prepared.Window.Window, deferredSequence)
	}
	seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, MaxPageEvents-1, paidContinuationTransport(1), "received")
	coverage := readPaidContinuation(t, fixture, scope)
	requireContinuation(t, coverage, "ready", deferredSequence-1, "", false)
	empty := readPaidUpload(t, fixture, scope, coverage, deferredSequence-1, paidContinuationTransport(2))
	if empty.Kind != "empty" || empty.ObservationCount != 0 || empty.Deferred != 1 {
		t.Fatalf("fresh deferred-tail read = %+v", empty)
	}
	deferred.OriginalMessageAt = &deferred.SourceTime
	if _, err := fixture.store.SaveInbound(fixture.ctx, deferred); err != nil {
		t.Fatalf("make formerly deferred predecessor eligible: %v", err)
	}
	windowCountBefore := paidPreparationWindowCount(t, fixture, prepared.ScopeID)
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	_, err = fixture.store.PreparePaidChatWindow(fixture.ctx, txn, scope, prepared.Window.Window.ThroughSequence)
	_ = txn.Rollback()
	if !errors.Is(err, ErrPaidPreparation) {
		t.Fatalf("next-window prepare after predecessor changed = %v, want ErrPaidPreparation", err)
	}
	if after := paidPreparationWindowCount(t, fixture, prepared.ScopeID); after != windowCountBefore {
		t.Fatalf("changed predecessor created next preparation window: count %d -> %d", windowCountBefore, after)
	}
}

func TestPaidPreparationContinuationAllowsCompleteAndFreshDeferredTailAdvance(t *testing.T) {
	t.Run("accepted complete window", func(t *testing.T) {
		fixture, scope := openPaidPreparationFixture(t)
		for index := 0; index < MaxPageEvents; index++ {
			addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("complete-advance-%03d", index), "eligible")
		}
		nextID := addPaidUploadMessage(t, fixture, scope, "complete-advance-next", "eligible")
		prepared := commitPaidPreparation(t, fixture, scope, 0)
		seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, MaxPageEvents, paidContinuationTransport(1), "received")
		coverage := readPaidContinuation(t, fixture, scope)
		requireContinuation(t, coverage, "complete", prepared.Window.Window.ThroughSequence, "", false)
		next := commitPaidPreparation(t, fixture, scope, prepared.Window.Window.ThroughSequence)
		if next.Kind != "prepared" || next.Window == nil || next.Window.Window.AfterSequence != prepared.Window.Window.ThroughSequence ||
			next.Window.Window.MemberCount != 1 || next.Window.members[0].EventID != nextID {
			t.Fatalf("next window after accepted complete predecessor = %+v", next)
		}
	})

	t.Run("fresh empty read proves deferred-only tail", func(t *testing.T) {
		fixture, scope := openPaidPreparationFixture(t)
		for index := 0; index < MaxPageEvents-1; index++ {
			addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("deferred-advance-%03d", index), "eligible")
		}
		deferred := lineageTestMessage(scope.AccountID, "deferred-advance-tail")
		deferred.PortalID = scope.PortalID
		deferredID, err := fixture.store.SaveInbound(fixture.ctx, deferred)
		if err != nil {
			t.Fatal(err)
		}
		nextID := addPaidUploadMessage(t, fixture, scope, "deferred-advance-next", "eligible")
		deferredSequence := paidMessageSequence(t, fixture, deferredID)
		prepared := commitPaidPreparation(t, fixture, scope, 0)
		seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, MaxPageEvents-1, paidContinuationTransport(1), "received")
		coverage := readPaidContinuation(t, fixture, scope)
		requireContinuation(t, coverage, "ready", deferredSequence-1, "", false)
		empty := readPaidUpload(t, fixture, scope, coverage, deferredSequence-1, paidContinuationTransport(2))
		if empty.Kind != "empty" || empty.Deferred != 1 || empty.ObservationCount != 0 {
			t.Fatalf("fresh read of deferred-only tail = %+v", empty)
		}
		next := commitPaidPreparation(t, fixture, scope, prepared.Window.Window.ThroughSequence)
		if next.Kind != "prepared" || next.Window == nil || next.Window.Window.AfterSequence != prepared.Window.Window.ThroughSequence ||
			next.Window.Window.MemberCount != 1 || next.Window.members[0].EventID != nextID {
			t.Fatalf("next window after verified deferred-only tail = %+v", next)
		}
	})
}

func TestReadSavedPaidChatUploadReconstructsExactOriginalAfterStoreReopen(t *testing.T) {
	fixture, scope, prepared, seed, transport := seedSavedUploadFixture(t)
	before := savedUploadState(t, fixture, prepared.ScopeID, prepared.Window.Window.ID)
	connectionID := fixture.store.ConnectionID()
	remountPaidPreparationFixture(t, fixture)
	if fixture.store.ConnectionID() != connectionID || fixture.store.ConnectionID() != scope.ConnectionID {
		t.Fatalf("persistent connection changed across store reopen: old=%s new=%s", connectionID, fixture.store.ConnectionID())
	}

	result, err := readSavedUpload(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, seed.BatchID)
	if err != nil {
		t.Fatal(err)
	}
	if result.Kind != "saved_ready" || result.Reason != "" || result.OriginalGeneration != paidContinuationGeneration ||
		result.Scope != scope || result.Upload.BatchID != seed.BatchID || result.Upload.BodyJSON != seed.BodyJSON ||
		result.Upload.BodySHA256 != seed.BodySHA256 || result.Upload.BodyBytes != seed.BodyBytes ||
		result.Upload.ObservationCount != seed.ObservationCount || result.Upload.SubsetThrough != seed.SubsetThrough ||
		result.Upload.Window.ID != prepared.Window.Window.ID || result.Upload.Window.IdentityDigest != prepared.Window.Window.IdentityDigest {
		t.Fatalf("saved continuation did not reconstruct the original batch: %+v", result)
	}
	if result.OriginalTransport != (SavedPaidUploadTransport{
		SessionID: transport.SessionID, ReservationID: transport.ReservationID, WorkerFence: transport.WorkerFence,
		LeaseID: transport.LeaseID, LeaseGeneration: transport.LeaseGeneration,
	}) {
		t.Fatalf("saved original transport changed or gained current authority: %+v", result.OriginalTransport)
	}
	bodyDigest := sha256.Sum256([]byte(result.Upload.BodyJSON))
	if result.Upload.BodyBytes != int64(len(result.Upload.BodyJSON)) || result.Upload.BodySHA256 != hex.EncodeToString(bodyDigest[:]) {
		t.Fatalf("reconstructed body digest/length differs: bytes=%d body=%d sha=%s", result.Upload.BodyBytes, len(result.Upload.BodyJSON), result.Upload.BodySHA256)
	}
	var body paidUploadBody
	if err := json.Unmarshal([]byte(result.Upload.BodyJSON), &body); err != nil {
		t.Fatal(err)
	}
	if body.ConnectionGeneration != paidContinuationGeneration || len(body.Observations) != 2 ||
		body.Observations[0].Text != "first original" || body.Observations[1].Text != "second original" {
		t.Fatalf("saved body changed its original generation or ordered members: %+v", body)
	}
	if result.Lookup.ConnectionGeneration != paidContinuationGeneration || result.Lookup.BatchID != seed.BatchID ||
		result.Lookup.BodySHA256 != seed.BodySHA256 || result.Lookup.WindowID != fmt.Sprint(prepared.Window.Window.ID) {
		t.Fatalf("saved terminal lookup does not identify original obligation: %+v", result.Lookup)
	}
	lookupBinding, err := terminalLookupBinding(result.Lookup)
	if err != nil {
		t.Fatal(err)
	}
	lookupDigest := sha256.Sum256(lookupBinding)
	if result.LookupDigest != hex.EncodeToString(lookupDigest[:]) ||
		!uploadWindowHex(result.BindingDigest, 64) || !uploadWindowHex(result.MemberDigest, 64) {
		t.Fatalf("saved terminal identity digests invalid: lookup=%s binding=%s member=%s", result.LookupDigest, result.BindingDigest, result.MemberDigest)
	}
	if after := savedUploadState(t, fixture, prepared.ScopeID, prepared.Window.Window.ID); after != before {
		t.Fatalf("saved read changed original batch/member/preparation/terminal evidence:\nbefore %s\nafter  %s", before, after)
	}
}

func TestReadSavedPaidChatUploadBlocksChangedSourceWithoutChangingSavedObligation(t *testing.T) {
	for _, change := range []string{"edited_text", "deleted", "media", "revision", "link_epoch"} {
		t.Run(change, func(t *testing.T) {
			fixture, scope, prepared, seed, _ := seedSavedUploadFixture(t)
			var eventID string
			if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_paid_upload_member WHERE batch_id=? ORDER BY sequence LIMIT 1`, seed.BatchID).Scan(&eventID); err != nil {
				t.Fatal(err)
			}
			switch change {
			case "edited_text":
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET text='edited after upload' WHERE event_id=?`, eventID); err != nil {
					t.Fatal(err)
				}
			case "deleted":
				if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{Network: scope.Network, AccountID: scope.AccountID,
					PortalID: scope.PortalID, ReceiverID: scope.AccountID, MessageID: "saved-first", MappedEventID: eventID}); err != nil {
					t.Fatal(err)
				}
			case "media":
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET media_handle='attachment-handle' WHERE event_id=?`, eventID); err != nil {
					t.Fatal(err)
				}
			case "revision":
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET revision_id='2' WHERE event_id=?`, eventID); err != nil {
					t.Fatal(err)
				}
			case "link_epoch":
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_account_lineage SET epoch=? WHERE account_id=?`, strings.Repeat("b", 48), scope.AccountID); err != nil {
					t.Fatal(err)
				}
			}
			before := savedUploadState(t, fixture, prepared.ScopeID, prepared.Window.Window.ID)
			result, err := readSavedUpload(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, seed.BatchID)
			if err != nil {
				t.Fatal(err)
			}
			if result.Kind != "saved_blocked" || result.Reason != "source_changed" || result.Upload.BodyJSON != "" {
				t.Fatalf("changed source returned saved body: %+v", result)
			}
			if after := savedUploadState(t, fixture, prepared.ScopeID, prepared.Window.Window.ID); after != before {
				t.Fatalf("blocked source reread changed saved obligation:\nbefore %s\nafter  %s", before, after)
			}
		})
	}
}

func TestReadSavedPaidChatUploadDeniesForeignInstallationAndMissingBatch(t *testing.T) {
	fixture, scope, prepared, seed, _ := seedSavedUploadFixture(t)
	before := savedUploadState(t, fixture, prepared.ScopeID, prepared.Window.Window.ID)
	for _, request := range []struct {
		name, installationID, batchID string
	}{
		{name: "foreign installation", installationID: "other-installation", batchID: seed.BatchID},
		{name: "missing batch", installationID: scope.InstallationID, batchID: strings.Repeat("b", 64)},
	} {
		t.Run(request.name, func(t *testing.T) {
			result, err := readSavedUpload(t, fixture, scope.ControlOrigin, scope.ActorID, request.installationID, request.batchID)
			if err != nil {
				t.Fatal(err)
			}
			if result.Kind != "saved_blocked" || result.Reason != "batch_conflict" || result.Upload.BodyJSON != "" {
				t.Fatalf("foreign or missing request returned saved body: %+v", result)
			}
		})
	}
	if after := savedUploadState(t, fixture, prepared.ScopeID, prepared.Window.Window.ID); after != before {
		t.Fatalf("denied lookup changed saved obligation:\nbefore %s\nafter  %s", before, after)
	}
}

func TestReadSavedPaidChatUploadRejectsMissingMemberAndTamperedWindow(t *testing.T) {
	for _, tamper := range []string{"member_missing", "window_digest"} {
		t.Run(tamper, func(t *testing.T) {
			fixture, scope, prepared, seed, _ := seedSavedUploadFixture(t)
			switch tamper {
			case "member_missing":
				if _, err := fixture.db.ExecContext(fixture.ctx, `DELETE FROM local_paid_upload_member WHERE batch_id=?`, seed.BatchID); err != nil {
					t.Fatal(err)
				}
			case "window_digest":
				if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_window SET identity_digest=? WHERE scope_id=? AND window_id=?`, strings.Repeat("b", 64), prepared.ScopeID, prepared.Window.Window.ID); err != nil {
					t.Fatal(err)
				}
			}
			before := savedUploadState(t, fixture, prepared.ScopeID, prepared.Window.Window.ID)
			result, err := readSavedUpload(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, seed.BatchID)
			if err != nil {
				t.Fatal(err)
			}
			reasonValid := result.Reason == "batch_conflict"
			if tamper == "window_digest" {
				reasonValid = reasonValid || result.Reason == "source_changed"
			}
			if result.Kind != "saved_blocked" || !reasonValid || result.Upload.BodyJSON != "" {
				t.Fatalf("tampered retained evidence returned saved body: %+v", result)
			}
			if after := savedUploadState(t, fixture, prepared.ScopeID, prepared.Window.Window.ID); after != before {
				t.Fatalf("tamper denial changed saved obligation:\nbefore %s\nafter  %s", before, after)
			}
		})
	}
}

func TestPaidPreparationContinuationRechecksPredecessorBeforeLaterWindowReplay(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	for index := 0; index < MaxPageEvents; index++ {
		addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("replay-predecessor-first-%03d", index), "eligible")
	}
	for index := 0; index < MaxPageEvents-1; index++ {
		addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("replay-predecessor-second-%03d", index), "eligible")
	}
	deferred := lineageTestMessage(scope.AccountID, "replay-predecessor-deferred")
	deferred.PortalID = scope.PortalID
	deferredID, err := fixture.store.SaveInbound(fixture.ctx, deferred)
	if err != nil {
		t.Fatal(err)
	}
	thirdID := addPaidUploadMessage(t, fixture, scope, "replay-predecessor-third", "eligible")
	deferredSequence := paidMessageSequence(t, fixture, deferredID)
	first := commitPaidPreparation(t, fixture, scope, 0)
	seedPaidContinuationReceipt(t, fixture, scope, first, 0, MaxPageEvents, paidContinuationTransport(1), "received")
	second := commitPaidPreparation(t, fixture, scope, first.Window.Window.ThroughSequence)
	seedPaidContinuationReceipt(t, fixture, scope, second, second.Window.Window.AfterSequence, MaxPageEvents-1, paidContinuationTransport(2), "received")
	coverage := commitPaidPreparation(t, fixture, scope, second.Window.Window.AfterSequence)
	requireContinuation(t, coverage, "ready", deferredSequence-1, "", false)
	empty := readPaidUpload(t, fixture, scope, coverage, deferredSequence-1, paidContinuationTransport(3))
	if empty.Kind != "empty" || empty.Deferred != 1 || empty.ObservationCount != 0 {
		t.Fatalf("fresh read of second-window deferred tail = %+v", empty)
	}
	third := commitPaidPreparation(t, fixture, scope, second.Window.Window.ThroughSequence)
	if third.Kind != "prepared" || third.Window == nil || third.Window.Window.MemberCount != 1 || third.Window.members[0].EventID != thirdID {
		t.Fatalf("third pre-existing window = %+v", third)
	}
	deferred.OriginalMessageAt = &deferred.SourceTime
	if _, err := fixture.store.SaveInbound(fixture.ctx, deferred); err != nil {
		t.Fatalf("make prior deferred source eligible: %v", err)
	}
	if _, err := preparePaidWindowErr(t, fixture, scope, third.Window.Window.AfterSequence); !errors.Is(err, ErrPaidPreparation) {
		t.Fatalf("replay later pre-existing window after predecessor changed = %v, want ErrPaidPreparation", err)
	}
	if count := paidPreparationWindowCount(t, fixture, first.ScopeID); count != 3 {
		t.Fatalf("predecessor recheck changed saved window count: got %d, want 3", count)
	}
}

func TestPaidPreparationContinuationConcurrentTailEnrichmentCannotPersistAdvance(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	if _, err := fixture.db.ExecContext(fixture.ctx, `PRAGMA journal_mode=WAL`); err != nil {
		t.Fatal(err)
	}
	for index := 0; index < MaxPageEvents-1; index++ {
		addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("writer-race-%03d", index), "eligible")
	}
	deferred := lineageTestMessage(scope.AccountID, "writer-race-deferred")
	deferred.PortalID = scope.PortalID
	deferredID, err := fixture.store.SaveInbound(fixture.ctx, deferred)
	if err != nil {
		t.Fatal(err)
	}
	addPaidUploadMessage(t, fixture, scope, "writer-race-next-window", "eligible")
	deferredSequence := paidMessageSequence(t, fixture, deferredID)
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, MaxPageEvents-1, paidContinuationTransport(1), "received")
	coverage := readPaidContinuation(t, fixture, scope)
	empty := readPaidUpload(t, fixture, scope, coverage, deferredSequence-1, paidContinuationTransport(2))
	if empty.Kind != "empty" || empty.Deferred != 1 {
		t.Fatalf("fresh read before competing writer = %+v", empty)
	}

	competitorDB, err := sql.Open("sqlite3", fixture.path+"?_journal_mode=WAL&_busy_timeout=5000&_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	competitorDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = competitorDB.Close() })
	competitorStore, err := NewStore(fixture.ctx, competitorDB)
	if err != nil {
		t.Fatal(err)
	}
	advance, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	var snapshotCount int64
	if err := advance.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_event WHERE sequence<=?`, prepared.Window.Window.ThroughSequence).Scan(&snapshotCount); err != nil || snapshotCount != MaxPageEvents {
		_ = advance.Rollback()
		t.Fatalf("establish prepare snapshot: rows=%d err=%v", snapshotCount, err)
	}
	deferred.OriginalMessageAt = &deferred.SourceTime
	if _, err := competitorStore.SaveInbound(fixture.ctx, deferred); err != nil {
		_ = advance.Rollback()
		t.Fatalf("commit competing source enrichment: %v", err)
	}
	_, prepareErr := fixture.store.PreparePaidChatWindow(fixture.ctx, advance, scope, prepared.Window.Window.ThroughSequence)
	commitErr := advance.Commit()
	if !isSQLiteBusy(prepareErr) && !isSQLiteBusy(commitErr) {
		t.Fatalf("competing source write did not force SQLite snapshot/commit conflict: prepare=%v commit=%v", prepareErr, commitErr)
	}
	if count := paidPreparationWindowCount(t, fixture, prepared.ScopeID); count != 1 {
		t.Fatalf("conflicting prepare persisted next window: count=%d, want 1", count)
	}
	var cursor int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT cursor_sequence FROM local_paid_prep_scope WHERE scope_id=?`, prepared.ScopeID).Scan(&cursor); err != nil {
		t.Fatal(err)
	}
	if cursor != prepared.Window.Window.ThroughSequence {
		t.Fatalf("conflicting prepare persisted cursor advance: got %d, want %d", cursor, prepared.Window.Window.ThroughSequence)
	}
}

func isSQLiteBusy(err error) bool {
	var sqliteError sqlite3.Error
	return errors.As(err, &sqliteError) && sqliteError.Code == sqlite3.ErrBusy
}

func TestPaidPreparationContinuationDeniesAdvanceAcrossPendingOrUnreplayableTail(t *testing.T) {
	for _, state := range []string{"pending", "unreplayable"} {
		t.Run(state, func(t *testing.T) {
			fixture, scope := openPaidPreparationFixture(t)
			sequences := make([]int64, MaxPageEvents)
			for index := range sequences {
				eventID := addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("%s-tail-%03d", state, index), "eligible")
				sequences[index] = paidMessageSequence(t, fixture, eventID)
			}
			addPaidUploadMessage(t, fixture, scope, state+"-next-window", "eligible")
			prepared := commitPaidPreparation(t, fixture, scope, 0)
			seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, MaxPageEvents-1, paidContinuationTransport(1), "received")
			seedPaidContinuationReceipt(t, fixture, scope, prepared, sequences[MaxPageEvents-3], 2, paidContinuationTransport(2), state)
			wantReason := "pending_receipt"
			if state == "unreplayable" {
				wantReason = "source_changed"
			}
			requireContinuation(t, readPaidContinuation(t, fixture, scope), "blocked", sequences[MaxPageEvents-2], wantReason, true)
			if _, err := preparePaidWindowErr(t, fixture, scope, prepared.Window.Window.ThroughSequence); !errors.Is(err, ErrPaidPreparation) {
				t.Fatalf("next-window prepare across %s tail = %v, want ErrPaidPreparation", state, err)
			}
			if count := paidPreparationWindowCount(t, fixture, prepared.ScopeID); count != 1 {
				t.Fatalf("blocked tail persisted next preparation window: count=%d", count)
			}
		})
	}
}

func TestPaidChatUploadReplaysFrozenBatchBeforeContinuationBlockedGuard(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	for index := 0; index < 3; index++ {
		addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("prior-replay-%d", index), "eligible")
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	transport := paidContinuationTransport(1)
	seed := seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, transport, "pending")
	requireContinuation(t, readPaidContinuation(t, fixture, scope), "blocked", 0, "pending_receipt", true)
	replay := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if replay.Kind != "ready" || replay.BatchID != seed.BatchID || replay.BodyJSON != seed.BodyJSON || replay.BodySHA256 != seed.BodySHA256 || replay.ObservationCount != 2 {
		t.Fatalf("exact saved replay did not precede new-batch continuation guard: seed=%+v replay=%+v", seed, replay)
	}
}

func TestPaidPreparationContinuationRejectsCorruptRetainedBatchAndTerminalBindings(t *testing.T) {
	for _, test := range []struct {
		name    string
		corrupt func(t *testing.T, fixture *lineageTestFixture, batchID string)
	}{
		{name: "batch identity", corrupt: func(t *testing.T, fixture *lineageTestFixture, batchID string) {
			t.Helper()
			if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_upload_batch SET body_bytes=body_bytes+1 WHERE batch_id=?`, batchID); err != nil {
				t.Fatal(err)
			}
		}},
		{name: "terminal member binding", corrupt: func(t *testing.T, fixture *lineageTestFixture, batchID string) {
			t.Helper()
			if _, err := fixture.db.ExecContext(fixture.ctx, `DROP TRIGGER local_paid_upload_terminal_immutable`); err != nil {
				t.Fatal(err)
			}
			if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_upload_terminal SET member_binding=x'00' WHERE batch_id=?`, batchID); err != nil {
				t.Fatal(err)
			}
		}},
		{name: "noncanonical terminal payload", corrupt: func(t *testing.T, fixture *lineageTestFixture, batchID string) {
			t.Helper()
			if _, err := fixture.db.ExecContext(fixture.ctx, `DROP TRIGGER local_paid_upload_terminal_immutable`); err != nil {
				t.Fatal(err)
			}
			var payload string
			if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT terminal_payload FROM local_paid_upload_terminal WHERE batch_id=?`, batchID).Scan(&payload); err != nil {
				t.Fatal(err)
			}
			corrupt := strings.Replace(payload, `"kind":"committed"`, `"kind":"committed","kind":"committed"`, 1)
			if corrupt == payload {
				t.Fatalf("fixture terminal payload does not contain canonical kind property: %s", payload)
			}
			if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_upload_terminal SET terminal_payload=? WHERE batch_id=?`, corrupt, batchID); err != nil {
				t.Fatal(err)
			}
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			fixture, scope := openPaidPreparationFixture(t)
			addPaidUploadMessage(t, fixture, scope, "corrupt-continuation", "eligible")
			addPaidUploadMessage(t, fixture, scope, "corrupt-continuation-2", "eligible")
			prepared := commitPaidPreparation(t, fixture, scope, 0)
			seed := seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(1), "received")
			test.corrupt(t, fixture, seed.BatchID)
			if _, err := readPaidContinuationErr(t, fixture, scope); !errors.Is(err, ErrPaidPreparation) {
				t.Fatalf("corrupt retained receipt error=%v, want ErrPaidPreparation", err)
			}
		})
	}
}

func TestPaidPreparationContinuationAdvancesThrough100CanonicalSingletonReceiptsAndBounds101st(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	messages := make([]InboundMessage, MaxPageEvents)
	sequences := make([]int64, MaxPageEvents)
	for index := range messages {
		messages[index] = lineageTestMessage(scope.AccountID, fmt.Sprintf("bounded-singleton-%03d", index))
		messages[index].PortalID = scope.PortalID
		eventID, err := fixture.store.SaveInbound(fixture.ctx, messages[index])
		if err != nil {
			t.Fatal(err)
		}
		sequences[index] = paidMessageSequence(t, fixture, eventID)
	}
	addPaidUploadMessage(t, fixture, scope, "bounded-singleton-next-window", "eligible")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	if prepared.Window.Window.MemberCount != MaxPageEvents {
		t.Fatalf("window member count=%d, want %d", prepared.Window.Window.MemberCount, MaxPageEvents)
	}
	after := int64(0)
	for index := range messages {
		original := messages[index].SourceTime
		messages[index].OriginalMessageAt = &original
		if _, err := fixture.store.SaveInbound(fixture.ctx, messages[index]); err != nil {
			t.Fatalf("make singleton %d eligible: %v", index+1, err)
		}
		upload := acceptPaidContinuationUpload(t, fixture, scope, prepared, after, paidContinuationTransport(index+1))
		if upload.SubsetThrough != sequences[index] {
			t.Fatalf("singleton %d through=%d, want sequence %d", index+1, upload.SubsetThrough, sequences[index])
		}
		after = upload.SubsetThrough
		if index == 63 || index == 64 {
			requireContinuation(t, readPaidContinuation(t, fixture, scope), "ready", after, "", false)
		}
		if index == 99 {
			requireContinuation(t, readPaidContinuation(t, fixture, scope), "complete", after, "", false)
		}
	}
	seedPaidContinuationReceipt(t, fixture, scope, prepared, 0, 2, paidContinuationTransport(101), "pending")
	if _, err := readPaidContinuationErr(t, fixture, scope); !errors.Is(err, ErrPaidPreparation) {
		t.Fatalf("101 retained overlapping receipt rows error=%v, want ErrPaidPreparation", err)
	}
	rows, err := fixture.db.QueryContext(fixture.ctx, `EXPLAIN QUERY PLAN SELECT batch_id,state FROM local_paid_upload_batch WHERE scope_id=? AND window_id=? ORDER BY subset_after LIMIT 101`, prepared.ScopeID, prepared.Window.Window.ID)
	if err != nil {
		t.Fatal(err)
	}
	var plan strings.Builder
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		plan.WriteString(detail)
		plan.WriteByte('\n')
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		t.Fatal(err)
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.String(), "sqlite_autoindex_local_paid_upload_batch_2") || strings.Contains(plan.String(), "TEMP B-TREE FOR ORDER BY") {
		t.Fatalf("bounded ordered receipt read does not use the scope/window prefix index: %s", plan.String())
	}
}

func readPaidContinuationErr(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope) (PaidPreparation, error) {
	return preparePaidWindowErr(t, fixture, scope, 0)
}

func preparePaidWindowErr(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, expectedAfter int64) (PaidPreparation, error) {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer txn.Rollback()
	return fixture.store.PreparePaidChatWindow(fixture.ctx, txn, scope, expectedAfter)
}

func paidBatchCount(t *testing.T, fixture *lineageTestFixture, scopeID, windowID int64) int64 {
	t.Helper()
	var count int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_upload_batch WHERE scope_id=? AND window_id=?`, scopeID, windowID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func paidPreparationWindowCount(t *testing.T, fixture *lineageTestFixture, scopeID int64) int64 {
	t.Helper()
	var count int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_prep_window WHERE scope_id=?`, scopeID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}
