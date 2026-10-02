package localmatrix

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func paidUploadTransport() PaidUploadTransport {
	return PaidUploadTransport{Version: 1, SessionID: "session-a", ReservationID: "reservation-a", GrantID: "grant-a",
		SocketID: "socket-a", LeaseID: "lease-a", LeaseGeneration: 1, WorkerFence: 1}
}

func addPaidUploadMessage(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, id, body string) string {
	t.Helper()
	message := lineageTestMessage(scope.AccountID, id)
	message.PortalID = scope.PortalID
	message.Text = body
	original := message.SourceTime
	message.OriginalMessageAt = &original
	eventID, err := fixture.store.SaveInbound(fixture.ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	return eventID
}

func readPaidUpload(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, prepared PaidPreparation, subsetAfter int64, transport PaidUploadTransport) PaidUpload {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	result, err := fixture.store.ReadPaidChatUpload(fixture.ctx, txn, scope, strings.Repeat("a", 48), prepared.Window.Window.ID, subsetAfter, transport)
	if err != nil {
		_ = txn.Rollback()
		t.Fatal(err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	return result
}

func TestPaidChatUploadEmitsOnlySelectedOrdinaryMessageAndCanonicalBody(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	message := lineageTestMessage(scope.AccountID, "selected-message")
	message.PortalID = scope.PortalID
	message.Text = "quotes \" slash \\ newline\n snowman ☃"
	original := message.SourceTime
	message.OriginalMessageAt = &original
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
		t.Fatal(err)
	}
	other := lineageTestMessage(scope.AccountID, "other-chat")
	other.PortalID = "chat-b"
	other.OriginalMessageAt = &original
	if _, err := fixture.store.SaveInbound(fixture.ctx, other); err != nil {
		t.Fatal(err)
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	result := readPaidUpload(t, fixture, scope, prepared, 0, paidUploadTransport())
	if result.Kind != "ready" || result.ObservationCount != 1 || result.SubsetThrough != 1 || result.BodyBytes > MaxPaidUploadBytes {
		t.Fatalf("upload result = %+v", result)
	}
	digest := sha256.Sum256([]byte(result.BodyJSON))
	if result.BodySHA256 != hex.EncodeToString(digest[:]) {
		t.Fatalf("body digest = %s, recomputed %x", result.BodySHA256, digest)
	}
	var body struct {
		Version      int `json:"version"`
		Observations []struct {
			Text              string  `json:"text"`
			OriginalMessageAt *string `json:"originalMessageAt"`
		} `json:"observations"`
	}
	if err := json.Unmarshal([]byte(result.BodyJSON), &body); err != nil {
		t.Fatal(err)
	}
	if body.Version != 2 || len(body.Observations) != 1 || body.Observations[0].Text != message.Text || body.Observations[0].OriginalMessageAt == nil {
		t.Fatalf("canonical observation = %+v", body)
	}
	if !strings.Contains(result.BodyJSON, `\n`) || !strings.Contains(result.BodyJSON, `☃`) {
		t.Fatalf("body did not preserve canonical escaping/Unicode: %s", result.BodyJSON)
	}
}

func TestPaidChatUploadSplitsBeforeOversizedObservationAndUsesSelectedCursor(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	for index := 0; index < 40; index++ {
		addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("large-%02d", index), strings.Repeat("x", 30000))
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	transport := paidUploadTransport()
	first := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if first.Kind != "ready" || first.BodyBytes > MaxPaidUploadBytes || first.Pending == 0 || first.SubsetThrough <= 0 {
		t.Fatalf("bounded first upload = %+v", first)
	}
	var body struct {
		Through string `json:"through"`
	}
	if err := json.Unmarshal([]byte(first.BodyJSON), &body); err != nil {
		t.Fatal(err)
	}
	if body.Through != fmt.Sprint(first.SubsetThrough) {
		t.Fatalf("body through=%q, subset through=%d", body.Through, first.SubsetThrough)
	}
	second := readPaidUpload(t, fixture, scope, prepared, first.SubsetThrough, transport)
	if second.Kind != "ready" || second.SubsetAfter != first.SubsetThrough || second.SubsetThrough <= second.SubsetAfter {
		t.Fatalf("next selected subset = %+v", second)
	}
}

func TestPaidChatUploadResultRequiresExactBatchAndDigest(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	addPaidUploadMessage(t, fixture, scope, "writeback", "hello")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	transport := paidUploadTransport()
	result := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	for _, attempt := range []struct {
		name      string
		batchID   string
		digest    string
		transport PaidUploadTransport
	}{
		{name: "digest", batchID: result.BatchID, digest: strings.Repeat("0", 64), transport: transport},
		{name: "lease", batchID: result.BatchID, digest: result.BodySHA256, transport: func() PaidUploadTransport { changed := transport; changed.LeaseID = "other"; return changed }()},
		{name: "batch", batchID: strings.Repeat("0", 64), digest: result.BodySHA256, transport: transport},
	} {
		t.Run(attempt.name, func(t *testing.T) {
			txn, err := fixture.db.BeginTx(fixture.ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			err = fixture.store.RecordPaidChatUploadResult(fixture.ctx, txn, scope, strings.Repeat("a", 48), attempt.batchID, attempt.digest, attempt.transport, "received")
			_ = txn.Rollback()
			if err == nil {
				t.Fatal("mismatched result writeback accepted")
			}
		})
	}
	rotated := transport
	rotated.GrantID, rotated.SocketID = "grant-rotated", "socket-rotated"
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.store.RecordPaidChatUploadResult(fixture.ctx, txn, scope, strings.Repeat("a", 48), result.BatchID, result.BodySHA256, rotated, "received"); err != nil {
		_ = txn.Rollback()
		t.Fatal(err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
}

func TestPaidChatUploadDefersUnqualifiedMembersWithoutBody(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	ordinary := lineageTestMessage(scope.AccountID, "ordinary")
	ordinary.PortalID = scope.PortalID
	if _, err := fixture.store.SaveInbound(fixture.ctx, ordinary); err != nil {
		t.Fatal(err)
	}
	other := lineageTestMessage(scope.AccountID, "other")
	other.PortalID = "chat-b"
	original := other.SourceTime
	other.OriginalMessageAt = &original
	if _, err := fixture.store.SaveInbound(fixture.ctx, other); err != nil {
		t.Fatal(err)
	}
	removed := lineageTestMessage(scope.AccountID, "removed")
	removed.PortalID = scope.PortalID
	removed.OriginalMessageAt = &removed.SourceTime
	removedID, err := fixture.store.SaveInbound(fixture.ctx, removed)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, removalFor(removed, removedID)); err != nil {
		t.Fatal(err)
	}
	media := lineageTestMessage(scope.AccountID, "media")
	media.PortalID = scope.PortalID
	media.MediaHandle = "attachment-a"
	media.OriginalMessageAt = &media.SourceTime
	if _, err := fixture.store.SaveInbound(fixture.ctx, media); err != nil {
		t.Fatal(err)
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	result := readPaidUpload(t, fixture, scope, prepared, 0, paidUploadTransport())
	if result.Kind != "empty" || result.BodyJSON != "" || result.BodyBytes != 0 || result.ObservationCount != 0 || result.Deferred < 3 {
		t.Fatalf("unqualified members leaked upload body: %+v", result)
	}
}

func TestPaidChatUploadDefersMalformedOptionalProvenanceWithoutBody(t *testing.T) {
	for _, test := range []struct {
		name        string
		column      string
		value       string
		disposition string
	}{
		{name: "observed_at", column: "observed_at", value: "not-an-instant", disposition: "deferred_invalid"},
		{name: "reply_part_without_reply", column: "reply_to_part_id", value: "orphan-part", disposition: "deferred_variant"},
		{name: "original_message_at", column: "original_message_at", value: "not-an-instant", disposition: "deferred_provenance"},
	} {
		t.Run(test.name, func(t *testing.T) {
			fixture, scope := openPaidPreparationFixture(t)
			eventID := addPaidUploadMessage(t, fixture, scope, "malformed-"+test.name, "eligible before mutation")
			prepared := commitPaidPreparation(t, fixture, scope, 0)
			if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET `+test.column+`=? WHERE event_id=?`, test.value, eventID); err != nil {
				t.Fatal(err)
			}
			result := readPaidUpload(t, fixture, scope, prepared, 0, paidUploadTransport())
			if result.Kind != "empty" || result.BodyJSON != "" || result.ObservationCount != 0 || result.Deferred != 1 {
				t.Fatalf("malformed optional evidence emitted body: %+v", result)
			}
			var disposition string
			if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT upload_disposition FROM local_paid_prep_member WHERE scope_id=? AND window_id=? AND sequence=1`,
				prepared.ScopeID, prepared.Window.Window.ID).Scan(&disposition); err != nil || disposition != test.disposition {
				t.Fatalf("upload disposition=%q, err=%v; want %q", disposition, err, test.disposition)
			}
		})
	}
}

func TestPaidChatUploadReplayKeyIgnoresGrantAndSocketButBindsTransport(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	addPaidUploadMessage(t, fixture, scope, "replay", "hello")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	transport := paidUploadTransport()
	first := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	replayTransport := transport
	replayTransport.GrantID, replayTransport.SocketID = "rotated-grant", "rotated-socket"
	replay := readPaidUpload(t, fixture, scope, prepared, 0, replayTransport)
	if replay.BatchID != first.BatchID || replay.BodySHA256 != first.BodySHA256 || replay.BodyJSON != first.BodyJSON {
		t.Fatalf("exact natural-key replay changed: first=%+v replay=%+v", first, replay)
	}
	changed := transport
	changed.LeaseGeneration++
	next := readPaidUpload(t, fixture, scope, prepared, 0, changed)
	if next.BatchID == first.BatchID || next.BodySHA256 != first.BodySHA256 {
		t.Fatalf("changed transport did not retain independent obligation: first=%+v next=%+v", first, next)
	}
}

func TestPaidChatUploadMakesChangedSourceBatchUnreplayable(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	eventID := addPaidUploadMessage(t, fixture, scope, "scrub", "private body")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	transport := paidUploadTransport()
	first := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{Network: "whatsapp", AccountID: scope.AccountID,
		PortalID: scope.PortalID, ReceiverID: scope.AccountID, MessageID: "scrub", MappedEventID: eventID}); err != nil {
		t.Fatal(err)
	}
	result := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if result.Kind != "unreplayable" || result.BatchID != first.BatchID || result.BodyJSON != "" || result.BodySHA256 != first.BodySHA256 {
		t.Fatalf("scrubbed source batch remained replayable: %+v", result)
	}
}

func TestPaidChatUploadDefersEditSeenBeforeDelayedOriginal(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	edit := lineageTestMessage(scope.AccountID, "delayed-original")
	edit.PortalID = scope.PortalID
	edit.RevisionID = "messenger_ls_edit:2"
	edit.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}
	edit.Text = "edit arrived before original"
	if _, err := fixture.store.SaveInbound(fixture.ctx, edit); err != nil {
		t.Fatal(err)
	}
	original := lineageTestMessage(scope.AccountID, edit.MessageID)
	original.PortalID = scope.PortalID
	original.Text = "delayed original"
	original.OriginalMessageAt = &original.SourceTime
	if _, err := fixture.store.SaveInbound(fixture.ctx, original); err != nil {
		t.Fatal(err)
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	result := readPaidUpload(t, fixture, scope, prepared, 0, paidUploadTransport())
	if result.Kind != "empty" || result.BodyJSON != "" || result.ObservationCount != 0 || result.Deferred != 2 {
		t.Fatalf("edit-before-original parent emitted upload: %+v", result)
	}
	var disposition string
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT upload_disposition FROM local_paid_prep_member WHERE scope_id=? AND window_id=? AND sequence=2`,
		prepared.ScopeID, prepared.Window.Window.ID).Scan(&disposition); err != nil || disposition != "deferred_variant" {
		t.Fatalf("delayed original disposition=%q, err=%v; want deferred_variant", disposition, err)
	}
}

func TestPaidChatUploadDefersEditOutsideClosedWindowAfterReopen(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	originalID := addPaidUploadMessage(t, fixture, scope, "edit-after-window", "original before late edit")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	if prepared.Window.Window.MemberCount != 1 || prepared.Window.Window.ThroughSequence != 1 {
		t.Fatalf("original window = %+v", prepared.Window.Window)
	}
	edit := lineageTestMessage(scope.AccountID, "edit-after-window")
	edit.PortalID = scope.PortalID
	edit.RevisionID = "messenger_ls_edit:2"
	edit.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}
	edit.Text = "later edit outside the closed window"
	if _, err := fixture.store.SaveInbound(fixture.ctx, edit); err != nil {
		t.Fatal(err)
	}
	window, err := fixture.store.OpenUploadWindow(fixture.ctx, "whatsapp", scope.AccountID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if window == nil {
		t.Fatal("reopened upload window is nil")
	}
	_, members, err := fixture.store.ReadUploadWindow(fixture.ctx, "whatsapp", scope.AccountID, window.ID)
	if err != nil {
		t.Fatal(err)
	}
	if window.ID != prepared.Window.Window.ID || window.ThroughSequence != 1 || len(members) != 1 || members[0].EventID != originalID {
		t.Fatalf("reopened window changed after later edit: window=%+v members=%+v", window, members)
	}
	result := readPaidUpload(t, fixture, scope, prepared, 0, paidUploadTransport())
	if result.Kind != "empty" || result.BodyJSON != "" || result.ObservationCount != 0 || result.Deferred != 1 {
		t.Fatalf("original outside-window successor emitted upload: %+v", result)
	}
	var disposition string
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT upload_disposition FROM local_paid_prep_member WHERE scope_id=? AND window_id=? AND sequence=1`,
		prepared.ScopeID, prepared.Window.Window.ID).Scan(&disposition); err != nil || disposition != "deferred_variant" {
		t.Fatalf("original disposition=%q, err=%v; want deferred_variant", disposition, err)
	}
}

func TestPaidChatUploadDefersDifferentPartAndMakesFrozenBatchUnreplayable(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	originalID := addPaidUploadMessage(t, fixture, scope, "multi-part-parent", "original part")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	transport := paidUploadTransport()
	first := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if first.Kind != "ready" || first.ObservationCount != 1 {
		t.Fatalf("first batch = %+v", first)
	}
	otherPart := lineageTestMessage(scope.AccountID, "multi-part-parent")
	otherPart.PortalID = scope.PortalID
	otherPart.PartID = "part-1"
	otherPart.Text = "second part outside the closed window"
	otherPart.OriginalMessageAt = &otherPart.SourceTime
	otherPartID, err := fixture.store.SaveInbound(fixture.ctx, otherPart)
	if err != nil {
		t.Fatal(err)
	}
	if otherPartID == originalID {
		t.Fatal("different source part reused the original event ID")
	}
	result := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if result.Kind != "unreplayable" || result.BatchID != first.BatchID || result.BodyJSON != "" || result.BodySHA256 != first.BodySHA256 {
		t.Fatalf("different-part successor did not invalidate frozen replay: first=%+v next=%+v", first, result)
	}
	var state, digest string
	var bodyBytes, observationCount int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT state,body_sha256,body_bytes,observation_count FROM local_paid_upload_batch WHERE batch_id=?`, first.BatchID).
		Scan(&state, &digest, &bodyBytes, &observationCount); err != nil {
		t.Fatal(err)
	}
	if state != "unreplayable" || digest != first.BodySHA256 || bodyBytes != first.BodyBytes || observationCount != first.ObservationCount {
		t.Fatalf("frozen batch receipt was rewritten or cleared: state=%q digest=%q bytes=%d observations=%d", state, digest, bodyBytes, observationCount)
	}
	var storedMembers int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_upload_member WHERE batch_id=?`, first.BatchID).Scan(&storedMembers); err != nil || storedMembers != 1 {
		t.Fatalf("frozen batch member count=%d, err=%v; want retained member", storedMembers, err)
	}
	var obligationCount int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_upload_batch WHERE batch_id=?`, first.BatchID).Scan(&obligationCount); err != nil || obligationCount != 1 {
		t.Fatalf("frozen batch receipt count=%d, err=%v; want retained receipt", obligationCount, err)
	}
	var disposition string
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT upload_disposition FROM local_paid_prep_member WHERE scope_id=? AND window_id=? AND sequence=1`,
		prepared.ScopeID, prepared.Window.Window.ID).Scan(&disposition); err != nil || disposition != "deferred_variant" {
		t.Fatalf("original part disposition=%q, err=%v; want deferred_variant", disposition, err)
	}
}

func TestPaidChatUploadSingletonSuccessRemovalAndReopen(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	eventID := addPaidUploadMessage(t, fixture, scope, "singleton-parent", "single unchanged original")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	window, err := fixture.store.OpenUploadWindow(fixture.ctx, "whatsapp", scope.AccountID, 0)
	if err != nil {
		t.Fatal(err)
	}
	if window == nil {
		t.Fatal("reopened upload window is nil")
	}
	_, members, err := fixture.store.ReadUploadWindow(fixture.ctx, "whatsapp", scope.AccountID, window.ID)
	if err != nil {
		t.Fatal(err)
	}
	if window.ID != prepared.Window.Window.ID || len(members) != 1 || members[0].EventID != eventID {
		t.Fatalf("singleton reopen changed window: window=%+v members=%+v", window, members)
	}
	transport := paidUploadTransport()
	first := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if first.Kind != "ready" || first.ObservationCount != 1 {
		t.Fatalf("single ordinary original was deferred: %+v", first)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, InboundRemoval{Network: "whatsapp", AccountID: scope.AccountID,
		PortalID: scope.PortalID, ReceiverID: scope.AccountID, MessageID: "singleton-parent", MappedEventID: eventID}); err != nil {
		t.Fatal(err)
	}
	afterRemoval := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if afterRemoval.Kind != "unreplayable" || afterRemoval.BatchID != first.BatchID || afterRemoval.BodyJSON != "" || afterRemoval.BodySHA256 != first.BodySHA256 {
		t.Fatalf("removed singleton remained replayable: first=%+v after removal=%+v", first, afterRemoval)
	}

	removedFixture, removedScope := openPaidPreparationFixture(t)
	removedEventID := addPaidUploadMessage(t, removedFixture, removedScope, "removed-singleton", "removed original")
	if _, err := removedFixture.store.SaveRemoval(removedFixture.ctx, InboundRemoval{Network: "whatsapp", AccountID: removedScope.AccountID,
		PortalID: removedScope.PortalID, ReceiverID: removedScope.AccountID, MessageID: "removed-singleton", MappedEventID: removedEventID}); err != nil {
		t.Fatal(err)
	}
	removedPreparation := commitPaidPreparation(t, removedFixture, removedScope, 0)
	removedResult := readPaidUpload(t, removedFixture, removedScope, removedPreparation, 0, paidUploadTransport())
	if removedResult.Kind != "empty" || removedResult.BodyJSON != "" || removedResult.ObservationCount != 0 || removedResult.Deferred != 2 {
		t.Fatalf("removed singleton emitted upload: %+v", removedResult)
	}
	var removalDisposition string
	if err := removedFixture.db.QueryRowContext(removedFixture.ctx, `SELECT upload_disposition FROM local_paid_prep_member WHERE scope_id=? AND window_id=? AND sequence=1`,
		removedPreparation.ScopeID, removedPreparation.Window.Window.ID).Scan(&removalDisposition); err != nil || removalDisposition != "deferred_removed" {
		t.Fatalf("removed original disposition=%q, err=%v; want deferred_removed", removalDisposition, err)
	}
}

func TestPaidUploadParentSuccessorGuardUsesUniqueIdentityPrefixIndex(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	for index := 0; index < 32; index++ {
		message := lineageTestMessage(scope.AccountID, "indexed-parent")
		message.PortalID = scope.PortalID
		message.PartID = fmt.Sprintf("part-%02d", index)
		message.RevisionID = "messenger_ls_edit:" + fmt.Sprint(index+1)
		message.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: fmt.Sprint(index + 1)}
		message.Text = "finite indexed parent successor"
		if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
			t.Fatal(err)
		}
	}
	const query = `SELECT EXISTS(SELECT 1 FROM local_event
 WHERE network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?
 AND NOT (sequence=? AND event_id=?) LIMIT 1)`
	rows, err := fixture.db.QueryContext(fixture.ctx, `EXPLAIN QUERY PLAN `+query,
		"whatsapp", scope.AccountID, scope.PortalID, scope.AccountID, "indexed-parent", int64(33), "$not-an-event")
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
	planText := plan.String()
	t.Logf("EXPLAIN QUERY PLAN for full-parent EXISTS over 32 finite siblings:\n%s", planText)
	if !strings.Contains(planText, "sqlite_autoindex_local_event_2") {
		t.Fatalf("parent successor guard does not use the existing unique identity-prefix index:\n%s", planText)
	}
	if !strings.Contains(planText, "network=? AND account_id=? AND portal_id=? AND receiver_id=? AND message_id=?") {
		t.Fatalf("parent successor guard plan lacks equality search across the full parent prefix:\n%s", planText)
	}
	var successors bool
	if err := fixture.db.QueryRowContext(fixture.ctx, query,
		"whatsapp", scope.AccountID, scope.PortalID, scope.AccountID, "indexed-parent", int64(33), "$not-an-event").Scan(&successors); err != nil || !successors {
		t.Fatalf("finite sibling set not detected by parent EXISTS: exists=%t err=%v", successors, err)
	}
}

func TestPaidChatUploadAttemptCapIsPerReservation(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	for index := 0; index < 65; index++ {
		addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("cap-%02d", index), strings.Repeat("x", 1))
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	var firstBatchID string
	for index := int64(0); index < 64; index++ {
		transport := paidUploadTransport()
		transport.LeaseID = fmt.Sprintf("lease-%02d", index)
		transport.LeaseGeneration = index
		result := readPaidUpload(t, fixture, scope, prepared, 0, transport)
		if result.Kind != "ready" {
			t.Fatalf("attempt %d: %+v", index, result)
		}
		if index == 0 {
			firstBatchID = result.BatchID
		}
	}
	firstTransport := paidUploadTransport()
	firstTransport.LeaseID = "lease-00"
	firstTransport.LeaseGeneration = 0
	firstReplay := readPaidUpload(t, fixture, scope, prepared, 0, firstTransport)
	if firstReplay.Kind != "ready" || firstReplay.BatchID != firstBatchID {
		t.Fatalf("natural-key replay after cap = %+v, want batch %s", firstReplay, firstBatchID)
	}
	// A separate, valid preparation is a new natural key and must receive a typed
	// exhausted result without qualifying source rows or creating replay metadata.
	otherScope := scope
	otherScope.GroupID = "group-cap-check"
	otherPrepared := commitPaidPreparation(t, fixture, otherScope, 0)
	var batchesBefore, membersBefore, unqualifiedBefore int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_upload_batch WHERE reservation_id='reservation-a'`).Scan(&batchesBefore); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_upload_member`).Scan(&membersBefore); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_prep_member WHERE scope_id=? AND upload_disposition IS NULL`, otherPrepared.ScopeID).Scan(&unqualifiedBefore); err != nil {
		t.Fatal(err)
	}
	transport := paidUploadTransport()
	transport.LeaseID = "lease-64"
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	result, err := fixture.store.ReadPaidChatUpload(fixture.ctx, txn, otherScope, strings.Repeat("a", 48), otherPrepared.Window.Window.ID, 0, transport)
	if err != nil {
		_ = txn.Rollback()
		t.Fatal(err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	if result.Kind != "attempts_exhausted" || result.ScopeID != otherPrepared.ScopeID || result.Window.ID != otherPrepared.Window.Window.ID || result.BodyJSON != "" ||
		result.BodyBytes != 0 || result.ObservationCount != 0 || result.Pending != 0 || result.Deferred != 0 {
		t.Fatalf("65th new attempt result = %+v", result)
	}
	var batchesAfter, membersAfter, unqualifiedAfter int64
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_upload_batch WHERE reservation_id='reservation-a'`).Scan(&batchesAfter); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_upload_member`).Scan(&membersAfter); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT count(*) FROM local_paid_prep_member WHERE scope_id=? AND upload_disposition IS NULL`, otherPrepared.ScopeID).Scan(&unqualifiedAfter); err != nil {
		t.Fatal(err)
	}
	if batchesAfter != batchesBefore || membersAfter != membersBefore || unqualifiedAfter != unqualifiedBefore || unqualifiedAfter != 65 {
		t.Fatalf("exhausted attempt changed local metadata: batches %d->%d members %d->%d unqualified %d->%d",
			batchesBefore, batchesAfter, membersBefore, membersAfter, unqualifiedBefore, unqualifiedAfter)
	}

	for _, invalid := range []struct {
		name   string
		scope  PaidPreparationScope
		window int64
	}{
		{name: "scope", scope: func() PaidPreparationScope { changed := otherScope; changed.GroupID = "unknown-group"; return changed }(), window: otherPrepared.Window.Window.ID},
		{name: "window", scope: otherScope, window: otherPrepared.Window.Window.ID + 1},
	} {
		t.Run("validation_before_exhaustion/"+invalid.name, func(t *testing.T) {
			attemptTxn, err := fixture.db.BeginTx(fixture.ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			attempt, err := fixture.store.ReadPaidChatUpload(fixture.ctx, attemptTxn, invalid.scope, strings.Repeat("a", 48), invalid.window, 0, transport)
			_ = attemptTxn.Rollback()
			if !errors.Is(err, ErrPaidPreparation) || attempt.Kind == "attempts_exhausted" {
				t.Fatalf("invalid %s did not fail before cap: result=%+v err=%v", invalid.name, attempt, err)
			}
		})
	}
}
