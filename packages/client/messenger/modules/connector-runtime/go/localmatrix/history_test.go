package localmatrix

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/event"
)

func TestHistoryUpgradePreservesLegacyDataAndIsRepeatable(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "connector.db")
	open := func() (*sql.DB, *Store) {
		db, err := sql.Open("sqlite3", path)
		if err != nil {
			t.Fatal(err)
		}
		db.SetMaxOpenConns(1)
		store, err := NewStore(ctx, db)
		if err != nil {
			db.Close()
			t.Fatal(err)
		}
		return db, store
	}
	db, store := open()
	connectionID := store.ConnectionID()
	message := InboundMessage{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
		MessageID: "source-a", RevisionID: "0", SenderID: "peer-a",
		SourceTime: time.Date(2026, 9, 29, 0, 0, 0, 0, time.UTC), Text: "legacy event",
	}
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	command := SendCommand{Network: "whatsapp", AccountID: "owner-a", CommandID: "send-a", PortalID: "chat-a", Text: "legacy outbox"}
	send, err := store.ClaimSend(ctx, command, "txn-a", "$event-a")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	legacyDB, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	legacyDB.SetMaxOpenConns(1)
	dropSendStatusForLegacyFixture(t, ctx, legacyDB)
	if _, err := legacyDB.ExecContext(ctx, `DROP INDEX local_whatsapp_history_notice_order; DROP INDEX local_account_lineage_exact_epoch;
		DROP TABLE local_whatsapp_history_notice; DROP TABLE local_whatsapp_history_gap`); err != nil {
		legacyDB.Close()
		t.Fatalf("remove v15 history metadata from v7 fixture: %v", err)
	}
	dropContextTimeIndexForLegacyFixture(t, ctx, legacyDB)
	if _, err := legacyDB.ExecContext(ctx, `DROP INDEX local_event_chat_sequence; DROP INDEX local_message_removal_chat_sequence`); err != nil {
		legacyDB.Close()
		t.Fatalf("remove v12 indexes from historical schema: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `ALTER TABLE local_event DROP COLUMN link_epoch`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v7 event shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `ALTER TABLE local_message_removal DROP COLUMN link_epoch`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v7 removal shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `DROP TABLE local_account_lineage`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v7 lineage shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `DROP TABLE IF EXISTS local_paid_upload_terminal; DROP TABLE IF EXISTS local_paid_upload_member; DROP TABLE IF EXISTS local_paid_upload_batch;
		ALTER TABLE local_paid_prep_member DROP COLUMN upload_disposition;
		DROP TABLE local_paid_prep_member; DROP TABLE local_paid_prep_window; DROP TABLE local_paid_prep_scope; DROP TABLE local_upload_window`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v7 upload-window shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `UPDATE local_schema_version SET version=7,compat=7`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v7 schema version: %v", err)
	}
	if err := legacyDB.Close(); err != nil {
		t.Fatal(err)
	}
	db, store = open()
	defer db.Close()
	if store.ConnectionID() != connectionID {
		t.Fatal("legacy local identity changed during history upgrade")
	}
	events, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(events) != 1 || events[0].EventID != eventID {
		t.Fatalf("legacy event was not retained: %+v, %v", events, err)
	}
	replay, err := store.ClaimSend(ctx, command, "txn-other", "$event-other")
	if err != nil || replay.SourceTransactionID != send.SourceTransactionID || replay.EventID != send.EventID {
		t.Fatalf("legacy outbox was not retained: %+v, %v", replay, err)
	}
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != 27 {
		t.Fatalf("local schema version = %d, %v; want 27", version, err)
	}
	assertLocalSchemaCompatibility(t, ctx, db, 27)
	if _, err := db.ExecContext(ctx, `SELECT * FROM local_history_checkpoint`); err != nil {
		t.Fatalf("history checkpoint table missing after repeat open: %v", err)
	}
	var evidenceCount int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_source_evidence`).Scan(&evidenceCount); err != nil || evidenceCount != 0 {
		t.Fatalf("legacy local event gained unverified source evidence: count=%d err=%v", evidenceCount, err)
	}
}

func TestV4ToV8MigrationKeepsLegacyObservationAndOriginalTimeUnknown(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "legacy-v4.db")
	open := func() (*sql.DB, *Store) {
		db, err := sql.Open("sqlite3", path)
		if err != nil {
			t.Fatal(err)
		}
		db.SetMaxOpenConns(1)
		store, err := NewStore(ctx, db)
		if err != nil {
			db.Close()
			t.Fatal(err)
		}
		return db, store
	}
	db, store := open()
	message := InboundMessage{
		Network: "instagram", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
		MessageID: "legacy-source", RevisionID: "0", SenderID: "peer-a",
		SourceTime: time.Date(2026, 9, 29, 8, 0, 0, 0, time.UTC), Text: "legacy v4 row",
	}
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	// Recreate the v4 shape and version while retaining its already-written event.
	legacyDB, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	legacyDB.SetMaxOpenConns(1)
	dropSendStatusForLegacyFixture(t, ctx, legacyDB)
	if _, err := legacyDB.ExecContext(ctx, `DROP INDEX local_whatsapp_history_notice_order; DROP INDEX local_account_lineage_exact_epoch;
		DROP TABLE local_whatsapp_history_notice; DROP TABLE local_whatsapp_history_gap`); err != nil {
		legacyDB.Close()
		t.Fatalf("remove v15 history metadata from v4 fixture: %v", err)
	}
	dropContextTimeIndexForLegacyFixture(t, ctx, legacyDB)
	if _, err := legacyDB.ExecContext(ctx, `DROP INDEX local_event_chat_sequence; DROP INDEX local_message_removal_chat_sequence`); err != nil {
		legacyDB.Close()
		t.Fatalf("remove v12 indexes from historical schema: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `ALTER TABLE local_event DROP COLUMN observed_at`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v4 event shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `ALTER TABLE local_event DROP COLUMN original_message_at`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v4 original-time shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `ALTER TABLE local_event DROP COLUMN link_epoch`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v4 link-lineage shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `DROP TABLE local_message_removal; DROP TABLE local_observation_cursor`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v4 removal-observation shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `DROP TABLE local_account_lineage`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v4 link-lineage table shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `DROP TABLE IF EXISTS local_paid_upload_terminal; DROP TABLE IF EXISTS local_paid_upload_member; DROP TABLE IF EXISTS local_paid_upload_batch;
		ALTER TABLE local_paid_prep_member DROP COLUMN upload_disposition;
		DROP TABLE local_paid_prep_member; DROP TABLE local_paid_prep_window; DROP TABLE local_paid_prep_scope; DROP TABLE local_upload_window`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v4 upload-window shape: %v", err)
	}
	if _, err := legacyDB.ExecContext(ctx, `UPDATE local_schema_version SET version=4,compat=4`); err != nil {
		legacyDB.Close()
		t.Fatalf("prepare v4 schema version: %v", err)
	}
	if err := legacyDB.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = open()
	defer db.Close()
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != 27 {
		t.Fatalf("migrated local schema version = %d, %v; want 27", version, err)
	}
	assertLocalSchemaCompatibility(t, ctx, db, 27)
	legacyPage, err := store.ReadEvents(ctx, "instagram", "owner-a", 0, 10)
	if err != nil || len(legacyPage) != 1 || legacyPage[0].EventID != eventID || legacyPage[0].ObservedAt != nil || legacyPage[0].OriginalMessageAt != nil {
		t.Fatalf("legacy event times should remain unknown: %+v, %v", legacyPage, err)
	}
	if replayID, err := store.SaveInbound(ctx, message); err != nil || replayID != eventID {
		t.Fatalf("legacy exact replay changed event identity: %q, %v", replayID, err)
	}
	afterReplay, err := store.ReadEvents(ctx, "instagram", "owner-a", 0, 10)
	if err != nil || len(afterReplay) != 1 || afterReplay[0].ObservedAt != nil || afterReplay[0].OriginalMessageAt != nil {
		t.Fatalf("legacy replay must not invent event times: %+v, %v", afterReplay, err)
	}
}

func TestHistoryMigrationRejectsConflictingUnversionedTable(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "conflict.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err := db.ExecContext(ctx, `CREATE TABLE local_history_request (unexpected TEXT)`); err != nil {
		t.Fatal(err)
	}
	if _, err := NewStore(ctx, db); err == nil {
		t.Fatal("conflicting unversioned history table was accepted")
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM sqlite_master WHERE type='table' AND name='local_history_checkpoint'`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed migration left checkpoint table behind: count=%d err=%v", count, err)
	}
}

func TestHistoryRequestsReplayFenceCancelAndIsolate(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "history.db"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	request := HistoryRequest{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-a",
		ExpectedCheckpoint: 0, MaxMessages: 50,
	}
	claimed, err := store.ClaimHistoryRequest(ctx, request)
	if err != nil || claimed.Status != HistoryQueued || claimed.CheckpointGeneration != 0 {
		t.Fatalf("claim: %+v, %v", claimed, err)
	}
	replayed, err := store.ClaimHistoryRequest(ctx, request)
	if err != nil || replayed != claimed {
		t.Fatalf("exact retry changed request: %+v, %v", replayed, err)
	}
	changed := request
	changed.MaxMessages++
	if _, err := store.ClaimHistoryRequest(ctx, changed); !errors.Is(err, ErrHistoryRequestConflict) {
		t.Fatalf("changed payload error = %v", err)
	}
	if _, err := store.ClaimHistoryRequest(ctx, HistoryRequest{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-b",
		ExpectedCheckpoint: 1, MaxMessages: 20,
	}); !errors.Is(err, ErrHistoryCheckpointConflict) {
		t.Fatalf("stale checkpoint error = %v", err)
	}
	if _, err := store.ClaimHistoryRequest(ctx, HistoryRequest{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-b",
		ExpectedCheckpoint: 0, MaxMessages: 20,
	}); !errors.Is(err, ErrHistoryRequestActive) {
		t.Fatalf("second active request error = %v", err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, "whatsapp", "owner-a", "chat-a", "request-a", HistoryQueued, HistoryRunning); err != nil {
		t.Fatal(err)
	}
	cancelled, err := store.CancelHistoryRequest(ctx, "whatsapp", "owner-a", "chat-a", "request-a")
	if err != nil || cancelled.Status != HistoryCancelled {
		t.Fatalf("cancel: %+v, %v", cancelled, err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, "whatsapp", "owner-a", "chat-a", "request-a", HistoryRunning, HistoryWaitingForSource); !errors.Is(err, ErrHistoryRequestTransition) {
		t.Fatalf("late update after cancel error = %v", err)
	}
	if state, err := store.CancelHistoryRequest(ctx, "whatsapp", "owner-a", "chat-a", "request-a"); err != nil || state.Status != HistoryCancelled {
		t.Fatalf("repeated cancel: %+v, %v", state, err)
	}
	otherAccount, err := store.ClaimHistoryRequest(ctx, HistoryRequest{
		Network: "whatsapp", AccountID: "owner-b", PortalID: "chat-a", RequestID: "request-a",
		ExpectedCheckpoint: 0, MaxMessages: 10,
	})
	if err != nil || otherAccount.Status != HistoryQueued {
		t.Fatalf("other account was not isolated: %+v, %v", otherAccount, err)
	}
	otherChat, err := store.ClaimHistoryRequest(ctx, HistoryRequest{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-b", RequestID: "request-a",
		ExpectedCheckpoint: 0, MaxMessages: 10,
	})
	if err != nil || otherChat.Status != HistoryQueued {
		t.Fatalf("other chat was not isolated: %+v, %v", otherChat, err)
	}
	if state, err := store.ReadHistoryState(ctx, "whatsapp", "owner-b", "chat-a"); err != nil || state.RequestID != "request-a" || state.Status != HistoryQueued {
		t.Fatalf("isolated read: %+v, %v", state, err)
	}
}

func TestHistoryRequestsBecomeInterruptedOnRestart(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "restart.db")
	open := func() (*sql.DB, *Store) {
		db, err := sql.Open("sqlite3", path)
		if err != nil {
			t.Fatal(err)
		}
		db.SetMaxOpenConns(1)
		store, err := NewStore(ctx, db)
		if err != nil {
			db.Close()
			t.Fatal(err)
		}
		return db, store
	}
	db, store := open()
	request := HistoryRequest{Network: "instagram", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-a", MaxMessages: 5}
	if _, err := store.ClaimHistoryRequest(ctx, request); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, "instagram", "owner-a", "chat-a", "request-a", HistoryQueued, HistoryRunning); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, store = open()
	defer db.Close()
	state, err := store.ReadHistoryState(ctx, "instagram", "owner-a", "chat-a")
	if err != nil || state.Status != HistoryInterrupted {
		t.Fatalf("restart did not interrupt request: %+v, %v", state, err)
	}
	if _, err := store.ClaimHistoryRequest(ctx, HistoryRequest{
		Network: "instagram", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-b", MaxMessages: 5,
	}); err != nil {
		t.Fatalf("interrupted request kept chat locked: %v", err)
	}
}

func TestHistoryPageExpectationReplayAndConflicts(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "expectation.db"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	request := HistoryRequest{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-a",
		ExpectedCheckpoint: 0, MaxMessages: 2,
	}
	if _, err := store.ClaimHistoryRequest(ctx, request); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, "whatsapp", "owner-a", "chat-a", "request-a", HistoryQueued, HistoryRunning); err != nil {
		t.Fatal(err)
	}
	expected := HistoryPageExpectation{
		SourceCursor: "", NextCursor: "source-next", HasMore: true,
		Messages: []HistoryExpectedMessage{{MessageID: "message-a", Parts: []HistoryExpectedPart{
			{PartID: "text"}, {PartID: "attachment", DontBridge: true},
		}}},
	}
	if err := store.RecordHistoryPageExpectation(ctx, request, expected); err != nil {
		t.Fatalf("persist expectation: %v", err)
	}
	if err := store.RecordHistoryPageExpectation(ctx, request, expected); err != nil {
		t.Fatalf("exact expectation replay: %v", err)
	}
	changed := expected
	changed.NextCursor = "different-cursor"
	if err := store.RecordHistoryPageExpectation(ctx, request, changed); !errors.Is(err, ErrHistoryExpectationConflict) {
		t.Fatalf("changed expectation error = %v", err)
	}
	changedRequest := request
	changedRequest.MaxMessages++
	if err := store.RecordHistoryPageExpectation(ctx, changedRequest, expected); !errors.Is(err, ErrHistoryRequestConflict) {
		t.Fatalf("changed request payload error = %v", err)
	}
	if err := store.RecordHistoryPageExpectation(ctx, HistoryRequest{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", RequestID: "missing-request",
		ExpectedCheckpoint: 0, MaxMessages: 2,
	}, expected); !errors.Is(err, ErrHistoryRequestMissing) {
		t.Fatalf("wrong request error = %v", err)
	}
	state, err := store.ReadHistoryState(ctx, "whatsapp", "owner-a", "chat-a")
	if err != nil || state.CheckpointGeneration != 0 {
		t.Fatalf("expectation advanced checkpoint: %+v, %v", state, err)
	}
	var cursor sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT source_cursor FROM local_history_checkpoint WHERE network=? AND account_id=? AND portal_id=?`,
		"whatsapp", "owner-a", "chat-a").Scan(&cursor); err != nil || cursor.Valid {
		t.Fatalf("expectation advanced source cursor: %+v, %v", cursor, err)
	}
}

func TestHistoryPageExpectationRequiresRunningRequestAndCurrentCursor(t *testing.T) {
	for _, test := range []struct {
		name         string
		status       HistoryRequestStatus
		checkpoint   int64
		sourceCursor string
		want         error
	}{
		{name: "queued request", status: HistoryQueued, want: ErrHistoryRequestTransition},
		{name: "changed checkpoint", status: HistoryRunning, checkpoint: 1, sourceCursor: "", want: ErrHistoryCheckpointConflict},
		{name: "changed source cursor", status: HistoryRunning, checkpoint: 0, sourceCursor: "other-cursor", want: ErrHistoryCheckpointConflict},
	} {
		t.Run(test.name, func(t *testing.T) {
			ctx := context.Background()
			db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "scope.db"))
			if err != nil {
				t.Fatal(err)
			}
			db.SetMaxOpenConns(1)
			store, err := NewStore(ctx, db)
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			request := HistoryRequest{Network: "instagram", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-a", MaxMessages: 2}
			if _, err := store.ClaimHistoryRequest(ctx, request); err != nil {
				t.Fatal(err)
			}
			if test.status == HistoryRunning {
				if _, err := store.TransitionHistoryRequest(ctx, "instagram", "owner-a", "chat-a", "request-a", HistoryQueued, HistoryRunning); err != nil {
					t.Fatal(err)
				}
			}
			if test.checkpoint != 0 || test.sourceCursor != "" {
				if _, err := db.ExecContext(ctx, `UPDATE local_history_checkpoint SET checkpoint_generation=?, source_cursor=? WHERE network=? AND account_id=? AND portal_id=?`,
					test.checkpoint, test.sourceCursor, "instagram", "owner-a", "chat-a"); err != nil {
					t.Fatal(err)
				}
			}
			err = store.RecordHistoryPageExpectation(ctx, request, HistoryPageExpectation{SourceCursor: "", NextCursor: "next"})
			if !errors.Is(err, test.want) {
				t.Fatalf("expectation error = %v, want %v", err, test.want)
			}
			var count int
			if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_history_page_expectation`).Scan(&count); err != nil || count != 0 {
				t.Fatalf("rejected expectation persisted: count=%d err=%v", count, err)
			}
		})
	}
}

func TestHistoryPageExpectationBoundsSourceIdentityAndPayload(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "bounds.db"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	request := HistoryRequest{Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-a", MaxMessages: 2}
	if _, err := store.ClaimHistoryRequest(ctx, request); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, "whatsapp", "owner-a", "chat-a", "request-a", HistoryQueued, HistoryRunning); err != nil {
		t.Fatal(err)
	}
	valid := HistoryPageExpectation{NextCursor: "next"}
	invalid := []struct {
		name string
		page HistoryPageExpectation
	}{
		{name: "too many messages", page: HistoryPageExpectation{Messages: []HistoryExpectedMessage{{MessageID: "one"}, {MessageID: "two"}, {MessageID: "three"}}}},
		{name: "oversized message identity", page: HistoryPageExpectation{Messages: []HistoryExpectedMessage{{MessageID: string(make([]byte, MaxSendIDBytes+1))}}}},
		{name: "duplicate message", page: HistoryPageExpectation{Messages: []HistoryExpectedMessage{{MessageID: "same"}, {MessageID: "same"}}}},
		{name: "oversized part identity", page: HistoryPageExpectation{Messages: []HistoryExpectedMessage{{MessageID: "message", Parts: []HistoryExpectedPart{{PartID: string(make([]byte, MaxSendIDBytes+1))}}}}}},
		{name: "duplicate part", page: HistoryPageExpectation{Messages: []HistoryExpectedMessage{{MessageID: "message", Parts: []HistoryExpectedPart{{PartID: "same"}, {PartID: "same"}}}}}},
		{name: "too many parts", page: HistoryPageExpectation{Messages: []HistoryExpectedMessage{{MessageID: "message", Parts: make([]HistoryExpectedPart, MaxHistoryPageParts+1)}}}},
		{name: "oversized cursor", page: HistoryPageExpectation{SourceCursor: string(make([]byte, 4097))}},
		{name: "nul cursor", page: HistoryPageExpectation{NextCursor: "bad\x00cursor"}},
		{name: "oversized payload", page: func() HistoryPageExpectation {
			parts := make([]HistoryExpectedPart, MaxHistoryPageParts)
			for index := range parts {
				parts[index].PartID = strconv.Itoa(index) + ":" + strings.Repeat("x", MaxSendIDBytes-5)
			}
			return HistoryPageExpectation{NextCursor: "next", Messages: []HistoryExpectedMessage{{MessageID: "message", Parts: parts}}}
		}()},
	}
	for _, test := range invalid {
		t.Run(test.name, func(t *testing.T) {
			if err := store.RecordHistoryPageExpectation(ctx, request, test.page); err == nil {
				t.Fatal("invalid bounded expectation was accepted")
			}
			if err := store.RecordHistoryPageExpectation(ctx, request, valid); err != nil {
				t.Fatalf("invalid call changed state, preventing valid expectation: %v", err)
			}
			if _, err := db.ExecContext(ctx, `DELETE FROM local_history_page_expectation WHERE network=? AND account_id=? AND portal_id=? AND request_id=?`,
				request.Network, request.AccountID, request.PortalID, request.RequestID); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestHistoryPageExpectationPersistsAcrossRestartWithoutAdvancingCheckpoint(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "expectation-restart.db")
	open := func() (*sql.DB, *Store) {
		db, err := sql.Open("sqlite3", path)
		if err != nil {
			t.Fatal(err)
		}
		db.SetMaxOpenConns(1)
		store, err := NewStore(ctx, db)
		if err != nil {
			db.Close()
			t.Fatal(err)
		}
		return db, store
	}
	db, store := open()
	request := HistoryRequest{Network: "facebook_messenger", AccountID: "owner-a", PortalID: "chat-a", RequestID: "request-a", MaxMessages: 2}
	if _, err := store.ClaimHistoryRequest(ctx, request); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, "facebook_messenger", "owner-a", "chat-a", "request-a", HistoryQueued, HistoryRunning); err != nil {
		t.Fatal(err)
	}
	expected := HistoryPageExpectation{NextCursor: "expected-only", HasMore: true, Messages: []HistoryExpectedMessage{{MessageID: "message-a"}}}
	if err := store.RecordHistoryPageExpectation(ctx, request, expected); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, store = open()
	defer db.Close()
	state, err := store.ReadHistoryState(ctx, "facebook_messenger", "owner-a", "chat-a")
	if err != nil || state.Status != HistoryInterrupted || state.CheckpointGeneration != 0 {
		t.Fatalf("restart history state: %+v, %v", state, err)
	}
	if _, err := store.CompareHistoryPageExpectation(ctx, request, "telephone-computer-facebook_messenger"); !errors.Is(err, ErrHistoryRequestTransition) {
		t.Fatalf("interrupted request comparison: %v", err)
	}
	var body string
	if err := db.QueryRowContext(ctx, `SELECT body FROM local_history_page_expectation WHERE network=? AND account_id=? AND portal_id=? AND request_id=?`,
		request.Network, request.AccountID, request.PortalID, request.RequestID).Scan(&body); err != nil {
		t.Fatalf("restart lost the page expectation: %v", err)
	}
	var persisted HistoryPageExpectation
	if err := json.Unmarshal([]byte(body), &persisted); err != nil || persisted.NextCursor != expected.NextCursor || len(persisted.Messages) != 1 {
		t.Fatalf("persisted expectation = %+v, %v", persisted, err)
	}
	var sourceCursor sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT source_cursor FROM local_history_checkpoint WHERE network=? AND account_id=? AND portal_id=?`,
		request.Network, request.AccountID, request.PortalID).Scan(&sourceCursor); err != nil || sourceCursor.Valid {
		t.Fatalf("restart advanced source checkpoint: %+v, %v", sourceCursor, err)
	}
}

func TestHistoryPageComparisonReportsExactLocalObservationsWithoutAcceptance(t *testing.T) {
	ctx, db, store, bridge, portal, login, _ := newHistoryBackfillFixture(t)
	request := HistoryRequest{
		Network: "whatsapp", AccountID: string(login.ID), PortalID: string(portal.ID),
		RequestID: "compare-page", MaxMessages: 2,
	}
	if _, err := store.ClaimHistoryRequest(ctx, request); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, request.Network, request.AccountID, request.PortalID,
		request.RequestID, HistoryQueued, HistoryRunning); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CompareHistoryPageExpectation(ctx, request, string(bridge.ID)); !errors.Is(err, ErrHistoryExpectationMissing) {
		t.Fatalf("comparison before expectation: %v", err)
	}
	expected := HistoryPageExpectation{
		NextCursor: "page-cursor", HasMore: true,
		Messages: []HistoryExpectedMessage{
			{MessageID: "message-observed", Parts: []HistoryExpectedPart{
				{PartID: "text"}, {PartID: "skip", DontBridge: true}, {PartID: "caption"},
			}},
			{MessageID: "zero-part"},
		},
	}
	if err := store.RecordHistoryPageExpectation(ctx, request, expected); err != nil {
		t.Fatal(err)
	}
	before, err := store.CompareHistoryPageExpectation(ctx, request, string(bridge.ID))
	if err != nil || len(before.Parts) != 3 || len(before.ZeroPartMessageIDs) != 1 ||
		before.ZeroPartMessageIDs[0] != "zero-part" {
		t.Fatalf("comparison before backfill: %+v, %v", before, err)
	}
	for _, part := range before.Parts {
		if part.Status != HistoryPartMissingMapping {
			t.Fatalf("unmapped preflight part: %+v", part)
		}
	}
	message := &bridgev2.BackfillMessage{
		ID: "message-observed", Sender: bridgev2.EventSender{Sender: "peer-observed"},
		Timestamp: time.Date(2026, 9, 29, 1, 0, 0, 0, time.UTC),
		ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{
			{ID: "text", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "first"}},
			{ID: "skip", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "skipped"}, DontBridge: true},
			{ID: "caption", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "third"}},
		}},
	}
	var backfillErr error
	(&bridgev2.ManualBackfill{
		Source: login, Portal: portal,
		Data:         &bridgev2.FetchMessagesResponse{Cursor: "page-cursor", HasMore: true, Messages: []*bridgev2.BackfillMessage{message}},
		DoneCallback: func(err error) { backfillErr = err },
	}).Do(ctx)
	if backfillErr != nil {
		t.Fatalf("manual fixture backfill: %v", backfillErr)
	}
	observed, err := store.CompareHistoryPageExpectation(ctx, request, string(bridge.ID))
	if err != nil || len(observed.Parts) != 3 ||
		observed.Parts[0].Status != HistoryPartSent ||
		observed.Parts[1].Status != HistoryPartMappedSkip ||
		observed.Parts[2].Status != HistoryPartSent ||
		len(observed.ZeroPartMessageIDs) != 1 {
		t.Fatalf("comparison after backfill: %+v, %v", observed, err)
	}
	foreignBridge, err := store.CompareHistoryPageExpectation(ctx, request, "other-bridge")
	if err != nil || foreignBridge.Parts[0].Status != HistoryPartMissingMapping {
		t.Fatalf("foreign bridge mapping accepted: %+v, %v", foreignBridge, err)
	}
	for _, scope := range []struct {
		name      string
		accountID string
		portalID  string
	}{
		{name: "foreign account", accountID: "other-account", portalID: request.PortalID},
		{name: "foreign portal", accountID: request.AccountID, portalID: "other-portal"},
	} {
		t.Run(scope.name, func(t *testing.T) {
			foreign := request
			foreign.AccountID = scope.accountID
			foreign.PortalID = scope.portalID
			if _, err := store.ClaimHistoryRequest(ctx, foreign); err != nil {
				t.Fatal(err)
			}
			if _, err := store.TransitionHistoryRequest(ctx, foreign.Network, foreign.AccountID, foreign.PortalID,
				foreign.RequestID, HistoryQueued, HistoryRunning); err != nil {
				t.Fatal(err)
			}
			if err := store.RecordHistoryPageExpectation(ctx, foreign, expected); err != nil {
				t.Fatal(err)
			}
			unmapped, err := store.CompareHistoryPageExpectation(ctx, foreign, string(bridge.ID))
			if err != nil || len(unmapped.Parts) != 3 || unmapped.Parts[0].Status != HistoryPartMissingMapping {
				t.Fatalf("foreign scope matched another local mapping: %+v, %v", unmapped, err)
			}
		})
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM local_event WHERE network=? AND account_id=? AND portal_id=? AND message_id=? AND part_id=?`,
		request.Network, request.AccountID, request.PortalID, "message-observed", "caption"); err != nil {
		t.Fatal(err)
	}
	missingEvent, err := store.CompareHistoryPageExpectation(ctx, request, string(bridge.ID))
	if err != nil || missingEvent.Parts[2].Status != HistoryPartMissingEvent {
		t.Fatalf("mapping without durable local event: %+v, %v", missingEvent, err)
	}
	state, err := store.ReadHistoryState(ctx, request.Network, request.AccountID, request.PortalID)
	if err != nil || state.CheckpointGeneration != 0 || state.Availability != HistoryUnknown {
		t.Fatalf("comparison changed app checkpoint: %+v, %v", state, err)
	}
	if _, err := store.CancelHistoryRequest(ctx, request.Network, request.AccountID, request.PortalID,
		request.RequestID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CompareHistoryPageExpectation(ctx, request, string(bridge.ID)); !errors.Is(err, ErrHistoryRequestTransition) {
		t.Fatalf("cancelled request comparison: %v", err)
	}
}

func TestHistoryPageComparisonKeepsFailedMultipartIncompleteAfterCutoffRetry(t *testing.T) {
	ctx, db, store, bridge, portal, login, _ := newHistoryBackfillFixture(t)
	request := HistoryRequest{
		Network: "whatsapp", AccountID: string(login.ID), PortalID: string(portal.ID),
		RequestID: "multipart-page", MaxMessages: 1,
	}
	if _, err := store.ClaimHistoryRequest(ctx, request); err != nil {
		t.Fatal(err)
	}
	if _, err := store.TransitionHistoryRequest(ctx, request.Network, request.AccountID, request.PortalID,
		request.RequestID, HistoryQueued, HistoryRunning); err != nil {
		t.Fatal(err)
	}
	if err := store.RecordHistoryPageExpectation(ctx, request, HistoryPageExpectation{
		NextCursor: "next", HasMore: true,
		Messages: []HistoryExpectedMessage{{MessageID: "multipart", Parts: []HistoryExpectedPart{{PartID: "first"}, {PartID: "second"}}}},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_second_compared_part BEFORE INSERT ON local_event WHEN NEW.message_id='multipart' AND NEW.part_id='second' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`); err != nil {
		t.Fatal(err)
	}
	message := &bridgev2.BackfillMessage{
		ID: "multipart", Sender: bridgev2.EventSender{Sender: "peer"},
		Timestamp: time.Date(2026, 9, 29, 1, 1, 0, 0, time.UTC),
		ConvertedMessage: &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{
			{ID: "first", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "first"}},
			{ID: "second", Type: event.EventMessage, Content: &event.MessageEventContent{Body: "second"}},
		}},
	}
	var firstErr error
	(&bridgev2.ManualBackfill{
		Source: login, Portal: portal,
		Data:         &bridgev2.FetchMessagesResponse{Cursor: "first", HasMore: true, Messages: []*bridgev2.BackfillMessage{message}},
		DoneCallback: func(err error) { firstErr = err },
	}).Do(ctx)
	if firstErr == nil {
		t.Fatal("injected second-part failure was not reported")
	}
	if _, err := db.ExecContext(ctx, `DROP TRIGGER fail_second_compared_part`); err != nil {
		t.Fatal(err)
	}
	var retryErr error
	(&bridgev2.ManualBackfill{
		Source: login, Portal: portal,
		Data: &bridgev2.FetchMessagesResponse{Cursor: "retry", HasMore: true, AggressiveDeduplication: true,
			Messages: []*bridgev2.BackfillMessage{message}},
		DoneCallback: func(err error) { retryErr = err },
	}).Do(ctx)
	if retryErr != nil {
		t.Fatalf("cutoff retry: %v", retryErr)
	}
	observed, err := store.CompareHistoryPageExpectation(ctx, request, string(bridge.ID))
	if err != nil || len(observed.Parts) != 2 ||
		observed.Parts[0].Status != HistoryPartSent || observed.Parts[1].Status != HistoryPartMissingMapping {
		t.Fatalf("missing multipart part was counted as observed: %+v, %v", observed, err)
	}
	state, err := store.ReadHistoryState(ctx, request.Network, request.AccountID, request.PortalID)
	if err != nil || state.CheckpointGeneration != 0 {
		t.Fatalf("comparison advanced app checkpoint: %+v, %v", state, err)
	}
}
