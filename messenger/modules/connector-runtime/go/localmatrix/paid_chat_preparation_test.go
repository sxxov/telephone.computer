package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func openPaidPreparationFixture(t *testing.T) (*lineageTestFixture, PaidPreparationScope) {
	t.Helper()
	fixture := newLineageTestFixture(t, "account-a")
	epoch, err := fixture.store.RecordFirstWhatsAppLineage(
		fixture.ctx,
		string(fixture.bridge.ID),
		string(fixture.login.ID),
		"attempt-preparation",
	)
	if err != nil {
		t.Fatal(err)
	}
	return fixture, PaidPreparationScope{
		Version:           1,
		ControlOrigin:     "https://control.example.com",
		ActorID:           "actor-a",
		InstallationID:    "installation-a",
		RegistrationID:    "registration-a",
		SourceLinkID:      "source-link-a",
		OwnerConnectionID: "owner-connection-a",
		ConnectionID:      fixture.store.connectionID,
		Network:           "whatsapp",
		AccountID:         "account-a",
		LinkEpoch:         epoch,
		GroupID:           "group-a",
		PortalID:          "chat-a",
		AccessRevision:    0,
		RuleRevision:      0,
		SelectionMode:     "explicit",
		AssignmentID:      "assignment-a",
		AssignmentEpoch:   0,
	}
}

func commitPaidPreparation(
	t *testing.T,
	fixture *lineageTestFixture,
	scope PaidPreparationScope,
	expectedAfter int64,
) PaidPreparation {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	prepared, err := fixture.store.PreparePaidChatWindow(fixture.ctx, txn, scope, expectedAfter)
	if err != nil {
		_ = txn.Rollback()
		t.Fatalf("prepare paid chat window: %v", err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	return prepared
}

func TestPaidPreparationScopeSeparatesActorOriginGroupAndRevisions(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	message := lineageTestMessage(scope.AccountID, "scope-isolation")
	message.PortalID = scope.PortalID
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
		t.Fatal(err)
	}

	first := commitPaidPreparation(t, fixture, scope, 0)
	if first.Kind != "prepared" || first.ScopeID <= 0 || first.CursorSequence != 1 {
		t.Fatalf("initial scope preparation = %+v", first)
	}
	variants := []struct {
		name string
		edit func(*PaidPreparationScope)
	}{
		{name: "actor", edit: func(scope *PaidPreparationScope) { scope.ActorID = "actor-b" }},
		{name: "origin", edit: func(scope *PaidPreparationScope) { scope.ControlOrigin = "https://other.example.com" }},
		{name: "group", edit: func(scope *PaidPreparationScope) { scope.GroupID = "group-b" }},
		{name: "access_revision", edit: func(scope *PaidPreparationScope) { scope.AccessRevision = 1 }},
		{name: "rule_revision", edit: func(scope *PaidPreparationScope) { scope.RuleRevision = 1 }},
		{name: "assignment_revision", edit: func(scope *PaidPreparationScope) { scope.AssignmentEpoch = 1 }},
	}
	seen := map[int64]struct{}{first.ScopeID: {}}
	for _, variant := range variants {
		t.Run(variant.name, func(t *testing.T) {
			changed := scope
			variant.edit(&changed)
			prepared := commitPaidPreparation(t, fixture, changed, 0)
			if prepared.Kind != "prepared" || prepared.ScopeID <= 0 || prepared.CursorSequence != 1 {
				t.Fatalf("variant preparation = %+v", prepared)
			}
			if _, exists := seen[prepared.ScopeID]; exists {
				t.Fatalf("scope %q reused scope ID %d", variant.name, prepared.ScopeID)
			}
			seen[prepared.ScopeID] = struct{}{}
		})
	}
	var scopes int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM local_paid_prep_scope`).Scan(&scopes); err != nil || scopes != len(variants)+1 {
		t.Fatalf("scope rows=%d err=%v, want %d isolated scopes", scopes, err, len(variants)+1)
	}

	changedNonKey := scope
	changedNonKey.RegistrationID = "registration-b"
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.PreparePaidChatWindow(fixture.ctx, txn, changedNonKey, 0); !errors.Is(err, ErrPaidPreparation) {
		t.Fatalf("same natural key with changed registration error=%v, want ErrPaidPreparation", err)
	}
	_ = txn.Rollback()
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM local_paid_prep_scope`).Scan(&scopes); err != nil || scopes != len(variants)+1 {
		t.Fatalf("conflicting identity changed scope rows=%d err=%v", scopes, err)
	}
}

func TestPaidPreparationOriginCanonicalParity(t *testing.T) {
	_, scope := openPaidPreparationFixture(t)
	for _, origin := range []string{
		"https://example.com",
		"https://xn--bcher-kva.example",
		"https://127.0.0.1",
		"https://[2001:db8::1]",
		"http://localhost",
		"http://127.0.0.1",
	} {
		t.Run("accept/"+origin, func(t *testing.T) {
			candidate := scope
			candidate.ControlOrigin = origin
			if err := candidate.Validate(); err != nil {
				t.Fatalf("canonical origin %q rejected: %v", origin, err)
			}
		})
	}
	for _, origin := range []string{
		"https://:123",
		"https://foo:",
		"https://bücher.example",
		"https://127.1",
		"https://0x7f.0.0.1",
		"https://0127.0.0.1",
		"http://[::1]:8080",
	} {
		t.Run("reject/"+origin, func(t *testing.T) {
			candidate := scope
			candidate.ControlOrigin = origin
			if err := candidate.Validate(); err == nil {
				t.Fatalf("noncanonical origin %q accepted", origin)
			}
		})
	}
}

func TestPaidPreparationDefersLegacyEpochBeforeSelectedAndOtherChats(t *testing.T) {
	fixture := newLineageTestFixture(t, "account-a")
	legacy := lineageTestMessage("account-a", "legacy-before-lineage")
	legacy.PortalID = "chat-a"
	if _, err := fixture.store.SaveInbound(fixture.ctx, legacy); err != nil {
		t.Fatal(err)
	}
	epoch, err := fixture.store.RecordFirstWhatsAppLineage(
		fixture.ctx,
		string(fixture.bridge.ID),
		string(fixture.login.ID),
		"attempt-preparation",
	)
	if err != nil {
		t.Fatal(err)
	}
	scope := paidPreparationScopeForFixture(fixture, epoch)
	selected := lineageTestMessage("account-a", "selected-current-lineage")
	selected.PortalID = scope.PortalID
	if _, err := fixture.store.SaveInbound(fixture.ctx, selected); err != nil {
		t.Fatal(err)
	}
	otherChat := lineageTestMessage("account-a", "other-chat-current-lineage")
	otherChat.PortalID = "chat-b"
	if _, err := fixture.store.SaveInbound(fixture.ctx, otherChat); err != nil {
		t.Fatal(err)
	}

	first := commitPaidPreparation(t, fixture, scope, 0)
	if first.Kind != "prepared" || first.Window == nil || first.Window.Window.MemberCount != 1 ||
		first.Window.Selected != 0 || first.Window.Deferred != 1 || first.CursorSequence != 1 {
		t.Fatalf("legacy epoch prefix result = %+v", first)
	}
	second := commitPaidPreparation(t, fixture, scope, first.CursorSequence)
	if second.Kind != "prepared" || second.Window == nil || second.Window.Window.MemberCount != 2 ||
		second.Window.Selected != 1 || second.Window.Deferred != 1 || second.CursorSequence != 3 {
		t.Fatalf("current lineage selected/other-chat result = %+v", second)
	}
	rows, err := fixture.db.QueryContext(fixture.ctx, `SELECT sequence,disposition FROM local_paid_prep_member
		WHERE scope_id=? ORDER BY sequence`, second.ScopeID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []struct {
		sequence    int64
		disposition string
	}
	for rows.Next() {
		var item struct {
			sequence    int64
			disposition string
		}
		if err := rows.Scan(&item.sequence, &item.disposition); err != nil {
			t.Fatal(err)
		}
		got = append(got, item)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 || got[0].sequence != 1 || got[0].disposition != "deferred_lineage" ||
		got[1].sequence != 2 || got[1].disposition != "selected_candidate" ||
		got[2].sequence != 3 || got[2].disposition != "deferred_other_chat" {
		t.Fatalf("persisted preparation dispositions = %+v", got)
	}
}

func TestPaidPreparationBoundsOneHundredMembersAndReplaysExactOldWindow(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	for i := 0; i < 101; i++ {
		message := lineageTestMessage(scope.AccountID, fmt.Sprintf("bounded-%03d", i))
		message.PortalID = scope.PortalID
		if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
			t.Fatal(err)
		}
	}

	first := commitPaidPreparation(t, fixture, scope, 0)
	if first.Kind != "prepared" || first.Window == nil || first.Window.Window.MemberCount != 100 ||
		first.Window.Selected != 100 || first.Window.Deferred != 0 || first.CursorSequence != 100 {
		t.Fatalf("first bounded window = %+v", first)
	}
	replay := commitPaidPreparation(t, fixture, scope, 0)
	if replay.Kind != "replayed" || replay.ScopeID != first.ScopeID || replay.CursorSequence != 100 ||
		replay.Window == nil || replay.Window.Window.ID != first.Window.Window.ID ||
		replay.Window.Window.IdentityDigest != first.Window.Window.IdentityDigest ||
		replay.Window.Selected != first.Window.Selected || replay.Window.Deferred != first.Window.Deferred {
		t.Fatalf("old exact retry did not return its window plus current cursor: first=%+v replay=%+v", first, replay)
	}
	var windows, members int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM local_paid_prep_window WHERE scope_id=?`, first.ScopeID).Scan(&windows); err != nil || windows != 1 {
		t.Fatalf("retry created a second preparation window: count=%d err=%v", windows, err)
	}
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM local_paid_prep_member WHERE scope_id=?`, first.ScopeID).Scan(&members); err != nil || members != 100 {
		t.Fatalf("first-window member count=%d err=%v", members, err)
	}

	second := commitPaidPreparation(t, fixture, scope, replay.CursorSequence)
	if second.Kind != "prepared" || second.Window == nil || second.Window.Window.MemberCount != 1 ||
		second.Window.Selected != 1 || second.Window.Deferred != 0 || second.CursorSequence != 101 {
		t.Fatalf("explicit next-window result = %+v", second)
	}
}

func TestPaidPreparationScrubbedOriginalAndLateRemovalSuccessor(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	original := lineageTestMessage(scope.AccountID, "scrubbed-preparation")
	original.PortalID = scope.PortalID
	original.Text = "private message body"
	original.MediaHandle = "private media handle"
	originalID, err := fixture.store.SaveInbound(fixture.ctx, original)
	if err != nil {
		t.Fatal(err)
	}
	first := commitPaidPreparation(t, fixture, scope, 0)
	if first.Kind != "prepared" || first.Window == nil || first.Window.Window.MemberCount != 1 ||
		first.Window.Selected != 1 || first.CursorSequence != 1 {
		t.Fatalf("original preparation = %+v", first)
	}
	removalID, err := fixture.store.SaveRemoval(fixture.ctx, removalFor(original, originalID))
	if err != nil {
		t.Fatal(err)
	}

	second := commitPaidPreparation(t, fixture, scope, first.CursorSequence)
	if second.Kind != "prepared" || second.Window == nil || second.Window.Window.MemberCount != 1 ||
		second.Window.Selected != 1 || second.Window.Deferred != 0 || second.CursorSequence != 2 {
		t.Fatalf("removal successor preparation = %+v", second)
	}
	var text, media string
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT text,media_handle FROM local_event WHERE event_id=?`, originalID).
		Scan(&text, &media); err != nil || text != "" || media != "" {
		t.Fatalf("preparation restored scrubbed content: text=%q media=%q err=%v", text, media, err)
	}
	var preparedBodyColumns int
	if err := fixture.db.QueryRowContext(fixture.ctx, `SELECT COUNT(*) FROM pragma_table_info('local_paid_prep_member')
		WHERE name IN ('text','media_handle','body','attachment')`).Scan(&preparedBodyColumns); err != nil || preparedBodyColumns != 0 {
		t.Fatalf("preparation member table contains body fields: count=%d err=%v", preparedBodyColumns, err)
	}
	rows, err := fixture.db.QueryContext(fixture.ctx, `SELECT sequence,kind,event_id,disposition FROM local_paid_prep_member
		WHERE scope_id=? ORDER BY sequence`, first.ScopeID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []struct {
		sequence    int64
		kind        string
		eventID     string
		disposition string
	}
	for rows.Next() {
		var item struct {
			sequence    int64
			kind        string
			eventID     string
			disposition string
		}
		if err := rows.Scan(&item.sequence, &item.kind, &item.eventID, &item.disposition); err != nil {
			t.Fatal(err)
		}
		got = append(got, item)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].sequence != 1 || got[0].kind != "event" || got[0].eventID != originalID ||
		got[1].sequence != 2 || got[1].kind != "removal" || got[1].eventID != removalID {
		t.Fatalf("preparation metadata did not retain both identities: %+v", got)
	}
}

func TestPaidPreparationRollsBackScopeWindowMembersAndCursor(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	message := lineageTestMessage(scope.AccountID, "rollback-preparation")
	message.PortalID = scope.PortalID
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.db.ExecContext(fixture.ctx, `CREATE TRIGGER reject_preparation_member
		BEFORE INSERT ON local_paid_prep_member BEGIN SELECT RAISE(ABORT,'injected preparation failure'); END`); err != nil {
		t.Fatal(err)
	}
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.PreparePaidChatWindow(fixture.ctx, txn, scope, 0); err == nil {
		_ = txn.Rollback()
		t.Fatal("member insert failure was ignored")
	}
	if err := txn.Rollback(); err != nil && !errors.Is(err, sql.ErrTxDone) {
		t.Fatal(err)
	}
	if _, err := fixture.db.ExecContext(fixture.ctx, `DROP TRIGGER reject_preparation_member`); err != nil {
		t.Fatal(err)
	}
	assertNoPaidPreparationWrites(t, fixture.db)

	cancelled, cancel := context.WithCancel(fixture.ctx)
	cancel()
	txn, err = fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.PreparePaidChatWindow(cancelled, txn, scope, 0); err == nil {
		_ = txn.Rollback()
		t.Fatal("cancelled preparation committed a result")
	}
	_ = txn.Rollback()
	assertNoPaidPreparationWrites(t, fixture.db)
}

func TestPaidPreparationRejectsCursorAndWindowHeadCorruption(t *testing.T) {
	for _, corruption := range []string{"backward_cursor", "forward_cursor", "head_through"} {
		t.Run(corruption, func(t *testing.T) {
			fixture, scope := openPaidPreparationFixture(t)
			message := lineageTestMessage(scope.AccountID, "cursor-"+corruption)
			message.PortalID = scope.PortalID
			if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
				t.Fatal(err)
			}
			prepared := commitPaidPreparation(t, fixture, scope, 0)
			if corruption == "backward_cursor" {
				_, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_scope SET cursor_sequence=0 WHERE scope_id=?`, prepared.ScopeID)
				if err != nil {
					t.Fatal(err)
				}
			} else if corruption == "forward_cursor" {
				_, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_scope SET cursor_sequence=2 WHERE scope_id=?`, prepared.ScopeID)
				if err != nil {
					t.Fatal(err)
				}
			} else {
				_, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_window SET through_sequence=2
					WHERE scope_id=? AND window_id=?`, prepared.ScopeID, prepared.Window.Window.ID)
				if err != nil {
					t.Fatal(err)
				}
			}
			txn, err := fixture.db.BeginTx(fixture.ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := fixture.store.PreparePaidChatWindow(fixture.ctx, txn, scope, 1); !errors.Is(err, ErrPaidPreparation) {
				t.Fatalf("corrupt preparation error=%v, want ErrPaidPreparation", err)
			}
			_ = txn.Rollback()
		})
	}
}

func TestPaidPreparationStoredScopeAndCursorRemainIntegers(t *testing.T) {
	fixture, scope := openPaidPreparationFixture(t)
	message := lineageTestMessage(scope.AccountID, "integer-identity")
	message.PortalID = scope.PortalID
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
		t.Fatal(err)
	}
	prepared := commitPaidPreparation(t, fixture, scope, 0)
	for _, column := range []string{"scope_id", "cursor_sequence"} {
		if _, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_scope SET `+column+`='invalid' WHERE scope_id=?`, prepared.ScopeID); err == nil {
			t.Fatalf("invalid text was stored in integer column %s", column)
		}
	}
	replay := commitPaidPreparation(t, fixture, scope, 0)
	if replay.Kind != "replayed" || replay.ScopeID != prepared.ScopeID || replay.CursorSequence != prepared.CursorSequence {
		t.Fatalf("rejected integer tampering changed saved preparation: %+v", replay)
	}
}

func TestPaidPreparationRechecksEveryStoredMemberTupleAndDisposition(t *testing.T) {
	for _, corruption := range []string{"sequence", "kind", "event_id", "disposition", "deleted", "extra"} {
		t.Run(corruption, func(t *testing.T) {
			fixture, scope := openPaidPreparationFixture(t)
			message := lineageTestMessage(scope.AccountID, "member-"+corruption)
			message.PortalID = scope.PortalID
			if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
				t.Fatal(err)
			}
			prepared := commitPaidPreparation(t, fixture, scope, 0)
			windowID := prepared.Window.Window.ID
			switch corruption {
			case "sequence":
				_, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_member SET sequence=2 WHERE scope_id=? AND window_id=?`, prepared.ScopeID, windowID)
				if err != nil {
					t.Fatal(err)
				}
			case "kind":
				_, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_member SET kind='removal' WHERE scope_id=? AND window_id=?`, prepared.ScopeID, windowID)
				if err != nil {
					t.Fatal(err)
				}
			case "event_id":
				_, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_member SET event_id='different-event' WHERE scope_id=? AND window_id=?`, prepared.ScopeID, windowID)
				if err != nil {
					t.Fatal(err)
				}
			case "disposition":
				_, err := fixture.db.ExecContext(fixture.ctx, `UPDATE local_paid_prep_member SET disposition='deferred_other_chat' WHERE scope_id=? AND window_id=?`, prepared.ScopeID, windowID)
				if err != nil {
					t.Fatal(err)
				}
			case "deleted":
				_, err := fixture.db.ExecContext(fixture.ctx, `DELETE FROM local_paid_prep_member WHERE scope_id=? AND window_id=?`, prepared.ScopeID, windowID)
				if err != nil {
					t.Fatal(err)
				}
			case "extra":
				_, err := fixture.db.ExecContext(fixture.ctx, `INSERT INTO local_paid_prep_member
					(scope_id,window_id,sequence,kind,event_id,disposition) VALUES (?, ?, 2, 'event', 'extra-event', 'selected_candidate')`,
					prepared.ScopeID, windowID)
				if err != nil {
					t.Fatal(err)
				}
			}
			assertPaidPreparationReplayFails(t, fixture, scope, prepared.ScopeID)
		})
	}
}

func TestPaidPreparationRejectsWindowDigestAndIdentityTampering(t *testing.T) {
	for _, corruption := range []string{"digest", "source_identity"} {
		t.Run(corruption, func(t *testing.T) {
			fixture, scope := openPaidPreparationFixture(t)
			message := lineageTestMessage(scope.AccountID, "window-"+corruption)
			message.PortalID = scope.PortalID
			eventID, err := fixture.store.SaveInbound(fixture.ctx, message)
			if err != nil {
				t.Fatal(err)
			}
			prepared := commitPaidPreparation(t, fixture, scope, 0)
			if corruption == "digest" {
				_, err = fixture.db.ExecContext(fixture.ctx, `UPDATE local_upload_window SET identity_digest=? WHERE window_id=?`,
					strings.Repeat("0", 64), prepared.Window.Window.ID)
			} else {
				_, err = fixture.db.ExecContext(fixture.ctx, `UPDATE local_event SET message_id=? WHERE event_id=?`,
					message.MessageID+"-changed", eventID)
			}
			if err != nil {
				t.Fatal(err)
			}
			txn, err := fixture.db.BeginTx(fixture.ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			_, err = fixture.store.PreparePaidChatWindow(fixture.ctx, txn, scope, 0)
			if corruption == "digest" && !errors.Is(err, ErrPaidPreparation) {
				t.Fatalf("summary digest corruption error=%v, want ErrPaidPreparation", err)
			}
			if corruption == "source_identity" && !errors.Is(err, ErrPaidPreparation) {
				t.Fatalf("source identity corruption error=%v, want ErrPaidPreparation", err)
			}
			_ = txn.Rollback()
		})
	}
}

func TestPaidPreparationRequiresPersistedLoginAndLineage(t *testing.T) {
	fixture := newLineageTestFixture(t, "account-a")
	scope := paidPreparationScopeForFixture(fixture, strings.Repeat("a", 48))
	message := lineageTestMessage(scope.AccountID, "unlinked-preparation")
	message.PortalID = scope.PortalID
	if _, err := fixture.store.SaveInbound(fixture.ctx, message); err != nil {
		t.Fatal(err)
	}
	call := func() error {
		txn, err := fixture.db.BeginTx(fixture.ctx, nil)
		if err != nil {
			return err
		}
		_, err = fixture.store.PreparePaidChatWindow(fixture.ctx, txn, scope, 0)
		_ = txn.Rollback()
		return err
	}
	if err := call(); !errors.Is(err, ErrPaidPreparation) {
		t.Fatalf("missing persisted lineage error=%v, want ErrPaidPreparation", err)
	}
	epoch, err := fixture.store.RecordFirstWhatsAppLineage(
		fixture.ctx,
		string(fixture.bridge.ID),
		string(fixture.login.ID),
		"attempt-preparation",
	)
	if err != nil {
		t.Fatal(err)
	}
	scope.LinkEpoch = epoch
	if err := fixture.bridge.DB.UserLogin.Delete(fixture.ctx, fixture.login.ID); err != nil {
		t.Fatal(err)
	}
	if err := call(); !errors.Is(err, ErrPaidPreparation) {
		t.Fatalf("deleted persisted login error=%v, want ErrPaidPreparation", err)
	}
	assertNoPaidPreparationWrites(t, fixture.db)
}

func paidPreparationScopeForFixture(fixture *lineageTestFixture, epoch string) PaidPreparationScope {
	return PaidPreparationScope{
		Version: 1, ControlOrigin: "https://control.example.com", ActorID: "actor-a",
		InstallationID: "installation-a", RegistrationID: "registration-a", SourceLinkID: "source-link-a",
		OwnerConnectionID: "owner-connection-a", ConnectionID: fixture.store.connectionID,
		Network: "whatsapp", AccountID: "account-a", LinkEpoch: epoch,
		GroupID: "group-a", PortalID: "chat-a", AccessRevision: 0, RuleRevision: 0,
		SelectionMode: "explicit", AssignmentID: "assignment-a", AssignmentEpoch: 0,
	}
}

func assertPaidPreparationReplayFails(
	t *testing.T,
	fixture *lineageTestFixture,
	scope PaidPreparationScope,
	scopeID int64,
) {
	t.Helper()
	txn, err := fixture.db.BeginTx(fixture.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.PreparePaidChatWindow(fixture.ctx, txn, scope, 0); !errors.Is(err, ErrPaidPreparation) {
		_ = txn.Rollback()
		t.Fatalf("replay after stored member corruption error=%v, want ErrPaidPreparation (scope %d)", err, scopeID)
	}
	_ = txn.Rollback()
}

func assertNoPaidPreparationWrites(t *testing.T, db *sql.DB) {
	t.Helper()
	for _, table := range []string{"local_paid_prep_scope", "local_paid_prep_window", "local_paid_prep_member", "local_upload_window"} {
		var count int
		if err := db.QueryRowContext(context.Background(), `SELECT COUNT(*) FROM `+table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("rolled-back preparation left %s rows=%d err=%v", table, count, err)
		}
	}
}
