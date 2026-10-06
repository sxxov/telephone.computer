package localmatrix

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func paidChatTerminalForLookup(t *testing.T, fixture *lineageTestFixture, origin, actor string, lookup PaidChatTerminalLookup) PaidChatTerminal {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer txn.Rollback()
	saved, err := fixture.store.readTerminalBatch(fixture.ctx, txn, origin, actor, lookup.BatchID)
	if err != nil {
		t.Fatal(err)
	}
	prepared, err := verifyPreparationWindow(fixture.ctx, txn, saved.scope, saved.scopeID, saved.windowID)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := txn.QueryContext(fixture.ctx, `SELECT sequence,kind,event_id FROM local_paid_upload_member WHERE batch_id=? ORDER BY sequence`, lookup.BatchID)
	if err != nil {
		t.Fatal(err)
	}
	members := make([]UploadWindowMember, 0, saved.count)
	for rows.Next() {
		var sequence int64
		var kind, eventID string
		if err := rows.Scan(&sequence, &kind, &eventID); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		for _, member := range prepared.members {
			if member.Sequence == sequence && member.Kind == kind && member.EventID == eventID {
				members = append(members, member)
				break
			}
		}
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	lookupBytes, err := terminalLookupBinding(lookup)
	if err != nil {
		t.Fatal(err)
	}
	bindingBytes, err := terminalUploadBinding(saved, prepared.Window, lookup.BatchID)
	if err != nil {
		t.Fatal(err)
	}
	memberBytes, err := terminalMemberBinding(members)
	if err != nil {
		t.Fatal(err)
	}
	digest := func(value []byte) string {
		hash := sha256.Sum256(value)
		return hex.EncodeToString(hash[:])
	}
	return PaidChatTerminal{
		Version: 1, Kind: "committed", Disposition: "complete_for_job", HistoryCoverage: "local_partial",
		LookupDigest: digest(lookupBytes), BindingDigest: digest(bindingBytes), ObservationCount: saved.count,
		MemberDigest: digest(memberBytes), CandidateID: hex.EncodeToString(make([]byte, 32)),
		CandidateDigest: fmt.Sprintf("%064x", 1), AcceptanceID: fmt.Sprintf("%064x", 2),
		AcceptanceDigest: fmt.Sprintf("%064x", 3), AcceptedAt: "2026-10-03T00:00:00.000Z",
	}
}

func paidChatTerminalLookup(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, batchID string) PaidChatTerminalLookup {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer txn.Rollback()
	lookups, err := fixture.store.ListPendingPaidChatTerminals(fixture.ctx, txn, scope.ControlOrigin, scope.ActorID, scope.InstallationID, "", 10)
	if err != nil {
		t.Fatal(err)
	}
	for _, lookup := range lookups {
		if lookup.BatchID == batchID {
			return lookup
		}
	}
	t.Fatalf("pending terminal lookup omitted batch %q", batchID)
	return PaidChatTerminalLookup{}
}

func recordPaidChatTerminal(t *testing.T, fixture *lineageTestFixture, origin, actor, installation string, lookup PaidChatTerminalLookup, terminal PaidChatTerminal) (string, error) {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	status, err := fixture.store.RecordPaidChatTerminal(fixture.ctx, txn, origin, actor, installation, lookup, terminal)
	if err != nil {
		_ = txn.Rollback()
		return "", err
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	return status, nil
}

func acceptPaidChatUploadBatch(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, prepared PaidPreparation, transport PaidUploadTransport, upload PaidUpload) {
	t.Helper()
	if err := recordPaidUploadRead(t, fixture, scope, prepared, transport, upload); err != nil {
		t.Fatalf("record accepted upload receipt: %v", err)
	}
	lookup := paidChatTerminalLookup(t, fixture, scope, upload.BatchID)
	terminal := paidChatTerminalForLookup(t, fixture, scope.ControlOrigin, scope.ActorID, lookup)
	status, err := recordPaidChatTerminal(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, lookup, terminal)
	if err != nil || status != "recorded" {
		t.Fatalf("record accepted native terminal: status=%q err=%v", status, err)
	}
}

func TestPaidChatTerminalRecordsAndSuppressesOnlyAcceptedBatch(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	for index := 0; index < 40; index++ {
		addPaidUploadMessage(t, fixture, scope, fmt.Sprintf("terminal-large-%02d", index), strings.Repeat("x", 30000))
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	transport := paidUploadTransport()
	first := readPaidUpload(t, fixture, scope, prepared, 0, transport)
	if first.Kind != "ready" || first.Pending == 0 {
		t.Fatalf("first terminal test batch = %+v", first)
	}
	if err := recordPaidUploadRead(t, fixture, scope, prepared, transport, first); err != nil {
		t.Fatal(err)
	}
	lookup := paidChatTerminalLookup(t, fixture, scope, first.BatchID)
	terminal := paidChatTerminalForLookup(t, fixture, scope.ControlOrigin, scope.ActorID, lookup)
	if status, err := recordPaidChatTerminal(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, lookup, terminal); err != nil || status != "recorded" {
		t.Fatalf("record first terminal = %q, %v", status, err)
	}
	if status, err := recordPaidChatTerminal(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, lookup, terminal); err != nil || status != "duplicate" {
		t.Fatalf("repeat first terminal = %q, %v", status, err)
	}
	second := readPaidUpload(t, fixture, scope, prepared, first.SubsetThrough, transport)
	if second.Kind != "ready" || second.BatchID == first.BatchID {
		t.Fatalf("sibling terminal test batch = %+v", second)
	}
	if err := recordPaidUploadRead(t, fixture, scope, prepared, transport, second); err != nil {
		t.Fatal(err)
	}
	otherTransport := transport
	otherTransport.SessionID = "session-pending"
	otherTransport.ReservationID = "reservation-pending"
	otherTransport.LeaseID = "lease-pending"
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	unreplayable, err := seedLegacyPaidChatUpload(t, fixture.ctx, txn, fixture.store, scope, strings.Repeat("a", 48), prepared.Window.Window.ID, 0, 2, otherTransport)
	if err != nil {
		_ = txn.Rollback()
		t.Fatalf("seed independent frozen overlap: %v", err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := recordPaidChatUploadResult(t, fixture, scope, unreplayable.BatchID, unreplayable.BodySHA256, otherTransport, "unreplayable"); err != nil {
		t.Fatal(err)
	}
	listed := paidChatTerminalLookups(t, fixture, scope, "", 10)
	if hasPaidChatTerminalLookup(listed, first.BatchID) || !hasPaidChatTerminalLookup(listed, second.BatchID) || !hasPaidChatTerminalLookup(listed, unreplayable.BatchID) {
		t.Fatalf("pending terminals after acceptance = %+v", listed)
	}
	if got := readPaidUpload(t, fixture, scope, prepared, 0, transport); got.Kind != "empty" {
		t.Fatalf("accepted batch replay = %+v, want empty", got)
	}
	if got := readPaidUpload(t, fixture, scope, prepared, first.SubsetThrough, transport); got.Kind != "ready" || got.BatchID != second.BatchID {
		t.Fatalf("unaccepted sibling replay = %+v", got)
	}
	conflict := terminal
	conflict.AcceptanceDigest = fmt.Sprintf("%064x", 4)
	if _, err := recordPaidChatTerminal(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, lookup, conflict); err == nil {
		t.Fatal("accepted terminal conflict was treated as duplicate")
	}
}

func TestPaidChatTerminalRejectsChangedLookupAndAuthority(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	addPaidUploadMessage(t, fixture, scope, "terminal-mismatch", "private body")
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	batch := readPaidUpload(t, fixture, scope, prepared, 0, paidUploadTransport())
	lookup := paidChatTerminalLookup(t, fixture, scope, batch.BatchID)
	terminal := paidChatTerminalForLookup(t, fixture, scope.ControlOrigin, scope.ActorID, lookup)
	cases := []struct {
		name         string
		origin       string
		actor        string
		installation string
		lookup       PaidChatTerminalLookup
	}{
		{name: "wrong origin", origin: "https://other.example", actor: scope.ActorID, installation: scope.InstallationID, lookup: lookup},
		{name: "wrong actor", origin: scope.ControlOrigin, actor: "another-actor", installation: scope.InstallationID, lookup: lookup},
		{name: "wrong installation", origin: scope.ControlOrigin, actor: scope.ActorID, installation: "another-installation", lookup: lookup},
		{name: "wrong batch", origin: scope.ControlOrigin, actor: scope.ActorID, installation: scope.InstallationID, lookup: replaceLookup(lookup, func(value *PaidChatTerminalLookup) { value.BatchID = stringsOf('b', 64) })},
		{name: "wrong window", origin: scope.ControlOrigin, actor: scope.ActorID, installation: scope.InstallationID, lookup: replaceLookup(lookup, func(value *PaidChatTerminalLookup) { value.WindowID = "2" })},
		{name: "wrong window digest", origin: scope.ControlOrigin, actor: scope.ActorID, installation: scope.InstallationID, lookup: replaceLookup(lookup, func(value *PaidChatTerminalLookup) { value.WindowIdentityDigest = stringsOf('b', 64) })},
		{name: "wrong body", origin: scope.ControlOrigin, actor: scope.ActorID, installation: scope.InstallationID, lookup: replaceLookup(lookup, func(value *PaidChatTerminalLookup) { value.BodySHA256 = stringsOf('b', 64) })},
		{name: "wrong generation", origin: scope.ControlOrigin, actor: scope.ActorID, installation: scope.InstallationID, lookup: replaceLookup(lookup, func(value *PaidChatTerminalLookup) { value.ConnectionGeneration = stringsOf('b', 48) })},
		{name: "wrong lineage", origin: scope.ControlOrigin, actor: scope.ActorID, installation: scope.InstallationID, lookup: replaceLookup(lookup, func(value *PaidChatTerminalLookup) { value.LinkEpoch = stringsOf('b', 48) })},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			if _, err := recordPaidChatTerminal(t, fixture, testCase.origin, testCase.actor, testCase.installation, testCase.lookup, terminal); !errors.Is(err, ErrPaidPreparation) {
				t.Fatalf("record changed authority/lookup error=%v, want ErrPaidPreparation", err)
			}
		})
	}
}

func TestPaidChatTerminalListingScopesInstallationBeforePageLimit(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	addPaidUploadMessage(t, fixture, scope, "terminal-installation-page", "private body")
	firstPrepared := commitPaidPreparation(t, fixture, scope, 0)
	firstBatch := readPaidUpload(t, fixture, scope, firstPrepared, 0, paidUploadTransport())
	if firstBatch.Kind != "ready" {
		t.Fatalf("first installation batch = %+v", firstBatch)
	}
	otherScope := scope
	otherScope.InstallationID = "installation-b"
	otherPrepared := commitPaidPreparation(t, fixture, otherScope, 0)
	otherBatch := readPaidUpload(t, fixture, otherScope, otherPrepared, 0, paidUploadTransport())
	if otherBatch.Kind != "ready" || otherBatch.BatchID == firstBatch.BatchID {
		t.Fatalf("other installation batch = %+v", otherBatch)
	}

	// Authorize the later key so the earlier foreign row would occupy the page
	// if filtering happened after ORDER BY/LIMIT.
	pageScope, expectedBatch := scope, firstBatch.BatchID
	if otherBatch.BatchID > firstBatch.BatchID {
		pageScope, expectedBatch = otherScope, otherBatch.BatchID
	}
	listed := paidChatTerminalLookups(t, fixture, pageScope, "", 1)
	if len(listed) != 1 || listed[0].BatchID != expectedBatch {
		t.Fatalf("installation-scoped page = %+v, want only later authorized batch %q", listed, expectedBatch)
	}
}

func TestPaidChatTerminalSurvivesScrubbedSourceRemoval(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	message := lineageTestMessage(scope.AccountID, "terminal-after-removal")
	message.PortalID, message.Text = scope.PortalID, "private body"
	original := message.SourceTime
	message.OriginalMessageAt = &original
	eventID, err := fixture.store.SaveInbound(fixture.ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	batch := readPaidUpload(t, fixture, scope, prepared, 0, paidUploadTransport())
	if batch.Kind != "ready" {
		t.Fatalf("pre-removal batch = %+v", batch)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, removalFor(message, eventID)); err != nil {
		t.Fatal(err)
	}
	lookup := paidChatTerminalLookup(t, fixture, scope, batch.BatchID)
	terminal := paidChatTerminalForLookup(t, fixture, scope.ControlOrigin, scope.ActorID, lookup)
	if status, err := recordPaidChatTerminal(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, lookup, terminal); err != nil || status != "recorded" {
		t.Fatalf("record terminal after ordinary scrub/removal = %q, %v", status, err)
	}
}

func TestPaidChatTerminalRejectsCorruptRetainedIdentity(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	message := lineageTestMessage(scope.AccountID, "terminal-corrupt-identity")
	message.PortalID, message.Text = scope.PortalID, "private body"
	original := message.SourceTime
	message.OriginalMessageAt = &original
	eventID, err := fixture.store.SaveInbound(fixture.ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	batch := readPaidUpload(t, fixture, scope, prepared, 0, paidUploadTransport())
	lookup := paidChatTerminalLookup(t, fixture, scope, batch.BatchID)
	terminal := paidChatTerminalForLookup(t, fixture, scope.ControlOrigin, scope.ActorID, lookup)
	if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET message_id=? WHERE event_id=?`, "rewritten", eventID); err != nil {
		t.Fatal(err)
	}
	if _, err := recordPaidChatTerminal(t, fixture, scope.ControlOrigin, scope.ActorID, scope.InstallationID, lookup, terminal); !errors.Is(err, ErrUploadWindowCoverage) {
		t.Fatalf("record terminal with corrupt window identity error=%v, want ErrUploadWindowCoverage", err)
	}
}

func paidChatTerminalLookups(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, after string, limit int) []PaidChatTerminalLookup {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer txn.Rollback()
	lookups, err := fixture.store.ListPendingPaidChatTerminals(fixture.ctx, txn, scope.ControlOrigin, scope.ActorID, scope.InstallationID, after, limit)
	if err != nil {
		t.Fatal(err)
	}
	return lookups
}

func recordPaidChatUploadResult(t *testing.T, fixture *lineageTestFixture, scope PaidPreparationScope, batchID, bodySHA256 string, transport PaidUploadTransport, kind string) error {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		return err
	}
	if err := fixture.store.RecordPaidChatUploadResult(fixture.ctx, txn, scope, stringsOf('a', 48), batchID, bodySHA256, transport, kind); err != nil {
		_ = txn.Rollback()
		return err
	}
	return txn.Commit()
}

func hasPaidChatTerminalLookup(lookups []PaidChatTerminalLookup, batchID string) bool {
	for _, lookup := range lookups {
		if lookup.BatchID == batchID {
			return true
		}
	}
	return false
}

func replaceLookup(lookup PaidChatTerminalLookup, change func(*PaidChatTerminalLookup)) PaidChatTerminalLookup {
	change(&lookup)
	return lookup
}

func stringsOf(character byte, length int) string {
	return strings.Repeat(string(character), length)
}
