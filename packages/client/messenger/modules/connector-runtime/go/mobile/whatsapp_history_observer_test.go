package mobile

import (
	"context"
	"database/sql"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"telephone.computer/connector-runtime/localmatrix"
)

func newWhatsAppHistoryObserverFixture(t *testing.T, accountID string) (*Runtime, *nativeWhatsAppConnector, *whatsAppHistoryObserver) {
	t.Helper()
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, accountID)
	source := runtime.whatsAppSource
	epoch, err := runtime.store.RecordFirstWhatsAppLineage(context.Background(), string(runtime.bridge.ID), string(login.ID), "history-test-"+accountID)
	if err != nil {
		t.Fatal(err)
	}
	source.mu.RLock()
	capture, ok := source.captures[accountID]
	source.mu.RUnlock()
	if !ok {
		t.Fatal("offline login did not retain its validated capture")
	}
	observerCtx, cancel := context.WithCancel(source.historyCtx)
	observer := &whatsAppHistoryObserver{
		capture: capture,
		scope:   localmatrix.WhatsAppHistoryScope{AccountID: accountID, LinkEpoch: epoch, CaptureGeneration: int64(capture.version)},
		self:    types.NewADJID(accountID, 0, 1).ToNonAD(),
		ctx:     observerCtx,
		cancel:  cancel,
	}
	source.mu.Lock()
	source.observers[accountID] = observer
	source.mu.Unlock()
	t.Cleanup(cancel)
	return runtime, source, observer
}

func validWhatsAppHistoryEvent(accountID, notificationID string) *events.Message {
	directPath := "/history/chunk"
	syncType := waE2E.HistorySyncType(0)
	return &events.Message{
		Info: types.MessageInfo{
			MessageSource: types.MessageSource{Chat: types.NewADJID(accountID, 0, 1).ToNonAD(), Sender: types.NewADJID(accountID, 0, 1).ToNonAD(), IsFromMe: true},
			ID:            notificationID,
		},
		Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{HistorySyncNotification: &waE2E.HistorySyncNotification{
			DirectPath: &directPath, SyncType: &syncType, MediaKey: make([]byte, 32),
			FileSHA256: make([]byte, 32), FileEncSHA256: make([]byte, 32),
		}}},
	}
}

func TestWhatsAppHistoryObserverStoresOwnedProjectionAndOptionalPresence(t *testing.T) {
	accountID := "60123456831"
	runtime, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
	event := validWhatsAppHistoryEvent(accountID, "notification-owned")
	notification := event.Message.GetProtocolMessage().GetHistorySyncNotification()
	fileLength, zeroChunk, zeroProgress, zeroOldest := uint64(12), uint32(0), uint32(0), int64(0)
	notification.FileLength = &fileLength
	notification.ChunkOrder = &zeroChunk
	notification.Progress = &zeroProgress
	notification.OldestMsgInChunkTimestampSec = &zeroOldest
	encHandle, originalID := "", "original-message"
	notification.EncHandle, notification.OriginalMessageID = &encHandle, &originalID

	if got := source.handleWhatsAppHistoryEvent(observer, event); got != whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryStored) {
		t.Fatalf("callback outcome = %q, want stored", got)
	}
	// Mutating every source-owned buffer after return must not mutate the row.
	event.Info.ID = "mutated"
	*notification.DirectPath = "/mutated"
	notification.MediaKey[0] = 9
	notification.FileSHA256[0] = 9
	notification.FileEncSHA256[0] = 9
	*notification.EncHandle = "mutated"
	*notification.OriginalMessageID = "mutated"

	var id, syncType int64
	var sourceID, directPath string
	var key, fileHash, encHash []byte
	var gotEnc, gotOriginal sql.NullString
	var gotLength, chunk, progress, oldest sql.NullInt64
	if err := runtime.db.QueryRowContext(context.Background(), `SELECT id,source_notification_id,direct_path,media_key,file_sha256,file_enc_sha256,enc_handle,file_length,sync_type,chunk_order,progress,oldest_message_seconds,original_message_id FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).
		Scan(&id, &sourceID, &directPath, &key, &fileHash, &encHash, &gotEnc, &gotLength, &syncType, &chunk, &progress, &oldest, &gotOriginal); err != nil {
		t.Fatal(err)
	}
	if id < 1 || sourceID != "notification-owned" || directPath != "/history/chunk" || key[0] != 0 || fileHash[0] != 0 || encHash[0] != 0 ||
		!gotEnc.Valid || gotEnc.String != "" || !gotLength.Valid || gotLength.Int64 != 12 || syncType != 0 ||
		!chunk.Valid || chunk.Int64 != 0 || !progress.Valid || progress.Int64 != 0 || !oldest.Valid || oldest.Int64 != 0 || !gotOriginal.Valid || gotOriginal.String != "original-message" {
		t.Fatalf("persisted callback projection lost owned values or optional presence: id=%d source=%q path=%q enc=%+v length=%+v sync=%d chunk=%+v progress=%+v oldest=%+v original=%+v", id, sourceID, directPath, gotEnc, gotLength, syncType, chunk, progress, oldest, gotOriginal)
	}
}

func TestWhatsAppHistoryObserverSeparatesInlineAndControlCallbacks(t *testing.T) {
	accountID := "60123456832"
	runtime, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
	for _, payload := range [][]byte{[]byte{}, []byte{1}} {
		event := validWhatsAppHistoryEvent(accountID, "inline")
		event.Message.GetProtocolMessage().GetHistorySyncNotification().InitialHistBootstrapInlinePayload = payload
		if got := source.handleWhatsAppHistoryEvent(observer, event); got != whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryKnownGap) {
			t.Fatalf("present inline payload outcome = %q, want known_gap", got)
		}
	}
	if got := source.handleWhatsAppHistoryEvent(observer, validWhatsAppHistoryEvent(accountID, "remote-without-inline")); got != whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryStored) {
		t.Fatalf("absent inline payload outcome = %q, want stored", got)
	}
	for _, control := range []waE2E.HistorySyncType{7, 8} {
		event := validWhatsAppHistoryEvent(accountID, "control")
		notification := event.Message.GetProtocolMessage().GetHistorySyncNotification()
		notification.SyncType = &control
		if got := source.handleWhatsAppHistoryEvent(observer, event); got != whatsAppHistoryIgnoredControl {
			t.Fatalf("control %d outcome = %q, want ignored_control", control, got)
		}
	}
	var gapCount, noticeCount int
	if err := runtime.db.QueryRowContext(context.Background(), `SELECT observed_count FROM local_whatsapp_history_gap WHERE account_id=? AND reason='inline_payload'`, accountID).Scan(&gapCount); err != nil {
		t.Fatal(err)
	}
	if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).Scan(&noticeCount); err != nil {
		t.Fatal(err)
	}
	if gapCount != 2 || noticeCount != 1 {
		t.Fatalf("callback rows gap=%d notices=%d, want two inline gaps and one remote notice", gapCount, noticeCount)
	}
}

func TestWhatsAppHistoryObserverRejectsStaleCaptureAndCancelledObserver(t *testing.T) {
	accountID := "60123456833"
	_, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
	event := validWhatsAppHistoryEvent(accountID, "stale")
	source.mu.Lock()
	capture := source.captures[accountID]
	capture.version++
	source.captures[accountID] = capture
	source.mu.Unlock()
	if got := source.handleWhatsAppHistoryEvent(observer, event); got != whatsAppHistoryDurabilityUnconfirmed {
		t.Fatalf("stale capture outcome = %q, want durability_unconfirmed", got)
	}
	observer.cancel()
	if got := source.handleWhatsAppHistoryEvent(observer, event); got != whatsAppHistoryDurabilityUnconfirmed {
		t.Fatalf("cancelled observer outcome = %q, want durability_unconfirmed", got)
	}
}

func TestWhatsAppHistoryObserverDoesNotRearmOnSameRuntimeReload(t *testing.T) {
	accountID := "60123456834"
	_, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
	login := observer.capture.login
	if err := source.LoadUserLogin(context.Background(), login); err != nil {
		t.Fatal(err)
	}
	if got := source.handleWhatsAppHistoryEvent(observer, validWhatsAppHistoryEvent(accountID, "after-reload")); got != whatsAppHistoryDurabilityUnconfirmed {
		t.Fatalf("old observer outcome after recreation = %q, want durability_unconfirmed", got)
	}
	source.mu.RLock()
	_, rearmed := source.observers[accountID]
	_, recaptured := source.captures[accountID]
	source.mu.RUnlock()
	if rearmed || recaptured {
		t.Fatalf("same-runtime reload unexpectedly rearmed=%t recaptured=%t", rearmed, recaptured)
	}
}

func TestWhatsAppHistoryCallbacksStayWithinDeadlineUnderWALWriter(t *testing.T) {
	for _, path := range []string{"enqueue", "gap"} {
		t.Run(path, func(t *testing.T) {
			accountID := "60123456835"
			runtime, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
			databasePath := whatsAppRuntimeDatabasePath(t, runtime)
			writer, err := sql.Open("sqlite3", databasePath+"?_busy_timeout=5000&_foreign_keys=on&_journal_mode=WAL")
			if err != nil {
				t.Fatal(err)
			}
			defer writer.Close()
			tx, err := writer.BeginTx(context.Background(), nil)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := tx.ExecContext(context.Background(), `UPDATE local_schema_version SET version=version WHERE version=15`); err != nil {
				t.Fatal(err)
			}
			started := time.Now()
			callbackEvent := validWhatsAppHistoryEvent(accountID, "wal-contention")
			if path == "gap" {
				callbackEvent.Message.GetProtocolMessage().GetHistorySyncNotification().InitialHistBootstrapInlinePayload = []byte{}
			}
			got := source.handleWhatsAppHistoryEvent(observer, callbackEvent)
			elapsed := time.Since(started)
			if err := tx.Rollback(); err != nil {
				t.Fatal(err)
			}
			if elapsed > whatsAppHistoryCallbackLimit {
				t.Errorf("%s callback exceeded selected bound: elapsed=%s bound=%s outcome=%q", path, elapsed, whatsAppHistoryCallbackLimit, got)
			}
			if got != whatsAppHistoryDurabilityUnconfirmed {
				t.Errorf("%s callback outcome under WAL writer = %q, want durability_unconfirmed", path, got)
			}
			var notices, gaps int
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).Scan(&notices); err != nil {
				t.Fatal(err)
			}
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_gap WHERE account_id=?`, accountID).Scan(&gaps); err != nil {
				t.Fatal(err)
			}
			if notices != 0 || gaps != 0 {
				t.Errorf("post-rollback fixture state for failed %s callback has notices=%d gaps=%d", path, notices, gaps)
			}
		})
	}
}

func TestWhatsAppHistoryCallbacksStayWithinDeadlineWaitingForSingleHandlePool(t *testing.T) {
	for _, path := range []string{"enqueue", "gap"} {
		t.Run(path, func(t *testing.T) {
			accountID := "60123456836"
			runtime, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
			reserved, err := runtime.db.Conn(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			started := time.Now()
			callbackEvent := validWhatsAppHistoryEvent(accountID, "pool-contention")
			if path == "gap" {
				callbackEvent.Message.GetProtocolMessage().GetHistorySyncNotification().InitialHistBootstrapInlinePayload = []byte{}
			}
			got := source.handleWhatsAppHistoryEvent(observer, callbackEvent)
			elapsed := time.Since(started)
			if err := reserved.Close(); err != nil {
				t.Fatal(err)
			}
			if elapsed > whatsAppHistoryCallbackLimit {
				t.Errorf("%s callback exceeded selected bound waiting for pool: elapsed=%s bound=%s outcome=%q", path, elapsed, whatsAppHistoryCallbackLimit, got)
			}
			if got != whatsAppHistoryDurabilityUnconfirmed {
				t.Errorf("%s callback outcome while pool reserved = %q, want durability_unconfirmed", path, got)
			}
			var notices, gaps int
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).Scan(&notices); err != nil {
				t.Fatal(err)
			}
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_gap WHERE account_id=?`, accountID).Scan(&gaps); err != nil {
				t.Fatal(err)
			}
			if notices != 0 || gaps != 0 {
				t.Errorf("post-error fixture state for failed %s callback has notices=%d gaps=%d", path, notices, gaps)
			}
		})
	}
}

func whatsAppRuntimeDatabasePath(t *testing.T, runtime *Runtime) string {
	t.Helper()
	rows, err := runtime.db.QueryContext(context.Background(), `PRAGMA database_list`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var sequence int
		var name, path string
		if err := rows.Scan(&sequence, &name, &path); err != nil {
			t.Fatal(err)
		}
		if name == "main" && path != "" {
			return path
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	t.Fatal("runtime database has no main file path")
	return ""
}

func TestWhatsAppHistoryObserverTryRLockAndEarlyCancellationAreUnconfirmed(t *testing.T) {
	accountID := "60123456837"
	runtime, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
	event := validWhatsAppHistoryEvent(accountID, "unavailable-lock")
	source.mu.Lock()
	if got := source.handleWhatsAppHistoryEvent(observer, event); got != whatsAppHistoryDurabilityUnconfirmed {
		source.mu.Unlock()
		t.Fatalf("callback with unavailable capture read lock = %q, want durability_unconfirmed", got)
	}
	source.mu.Unlock()

	observer.cancel()
	if got := source.handleWhatsAppHistoryEvent(observer, validWhatsAppHistoryEvent(accountID, "early-cancel")); got != whatsAppHistoryDurabilityUnconfirmed {
		t.Fatalf("callback with cancelled lifecycle = %q, want durability_unconfirmed", got)
	}
	var notices, gaps int
	if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).Scan(&notices); err != nil {
		t.Fatal(err)
	}
	if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_gap WHERE account_id=?`, accountID).Scan(&gaps); err != nil {
		t.Fatal(err)
	}
	if notices != 0 || gaps != 0 {
		t.Fatalf("early-failure fixture state has notices=%d gaps=%d", notices, gaps)
	}
}

func TestWhatsAppHistoryObserverOriginalMessageIDBoundaries(t *testing.T) {
	emptyOriginal := ""
	maxOriginal := strings.Repeat("🙂", 64)
	overOriginal := strings.Repeat("a", 257)
	invalidUTF8Original := string([]byte{0xff})
	nulOriginal := "a\x00b"
	cases := []struct {
		name          string
		value         *string
		wantOutcome   whatsAppHistoryCallbackOutcome
		wantGapReason string
		wantStored    bool
	}{
		{name: "absent", wantOutcome: whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryStored), wantStored: true},
		{name: "present-empty", value: &emptyOriginal, wantOutcome: whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryStored), wantStored: true},
		{name: "256-utf8-bytes", value: &maxOriginal, wantOutcome: whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryStored), wantStored: true},
		{name: "257-bytes", value: &overOriginal, wantOutcome: whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryKnownGap), wantGapReason: string(localmatrix.WhatsAppHistoryGapMetadataOverLimit)},
		{name: "invalid-utf8", value: &invalidUTF8Original, wantOutcome: whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryKnownGap), wantGapReason: string(localmatrix.WhatsAppHistoryGapInvalidMetadata)},
		{name: "nul", value: &nulOriginal, wantOutcome: whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryKnownGap), wantGapReason: string(localmatrix.WhatsAppHistoryGapInvalidMetadata)},
		{name: "empty-notification-id", wantOutcome: whatsAppHistoryNotEligible},
		{name: "empty-direct-path", wantOutcome: whatsAppHistoryCallbackOutcome(localmatrix.WhatsAppHistoryKnownGap), wantGapReason: string(localmatrix.WhatsAppHistoryGapInvalidMetadata)},
	}
	for index, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			accountID := "6012345684" + string(rune('0'+index))
			runtime, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
			event := validWhatsAppHistoryEvent(accountID, "original-id-boundary")
			notification := event.Message.GetProtocolMessage().GetHistorySyncNotification()
			notification.OriginalMessageID = testCase.value
			if testCase.name == "empty-notification-id" {
				event.Info.ID = ""
			}
			if testCase.name == "empty-direct-path" {
				empty := ""
				notification.DirectPath = &empty
			}
			if got := source.handleWhatsAppHistoryEvent(observer, event); got != testCase.wantOutcome {
				t.Fatalf("callback outcome = %q, want %q", got, testCase.wantOutcome)
			}
			var noticeCount, gapCount int
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).Scan(&noticeCount); err != nil {
				t.Fatal(err)
			}
			if testCase.wantStored {
				if noticeCount != 1 {
					t.Fatalf("stored notice count = %d, want 1", noticeCount)
				}
				var original sql.NullString
				if err := runtime.db.QueryRowContext(context.Background(), `SELECT original_message_id FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).Scan(&original); err != nil {
					t.Fatal(err)
				}
				if testCase.value == nil && original.Valid || testCase.value != nil && (!original.Valid || original.String != *testCase.value) {
					t.Fatalf("stored OriginalMessageID = %+v, input presence/value = %#v", original, testCase.value)
				}
			} else {
				if noticeCount != 0 {
					t.Fatalf("invalid callback retained %d notices", noticeCount)
				}
				if testCase.wantGapReason != "" {
					if err := runtime.db.QueryRowContext(context.Background(), `SELECT observed_count FROM local_whatsapp_history_gap WHERE account_id=? AND reason=?`, accountID, testCase.wantGapReason).Scan(&gapCount); err != nil {
						t.Fatal(err)
					}
					if gapCount != 1 {
						t.Fatalf("gap count = %d, want 1 for %s", gapCount, testCase.wantGapReason)
					}
				} else if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_gap WHERE account_id=?`, accountID).Scan(&gapCount); err != nil {
					t.Fatal(err)
				} else if gapCount != 0 {
					t.Fatalf("not-eligible callback recorded %d durable gaps", gapCount)
				}
			}
		})
	}
}

func TestWhatsAppHistoryCallbacksCancelWhileWaitingForSingleHandlePool(t *testing.T) {
	for _, path := range []string{"enqueue", "gap"} {
		t.Run(path, func(t *testing.T) {
			accountID := "60123456838"
			runtime, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
			reserved, err := runtime.db.Conn(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			defer reserved.Close()
			before := runtime.db.Stats().WaitCount
			callbackEvent := validWhatsAppHistoryEvent(accountID, "cancelled-pool-wait")
			if path == "gap" {
				callbackEvent.Message.GetProtocolMessage().GetHistorySyncNotification().InitialHistBootstrapInlinePayload = []byte{}
			}
			type callbackResult struct {
				outcome whatsAppHistoryCallbackOutcome
				elapsed time.Duration
			}
			started := time.Now()
			result := make(chan callbackResult, 1)
			go func() {
				outcome := source.handleWhatsAppHistoryEvent(observer, callbackEvent)
				result <- callbackResult{outcome: outcome, elapsed: time.Since(started)}
			}()
			waitBy := time.Now().Add(time.Second)
			for runtime.db.Stats().WaitCount == before && time.Now().Before(waitBy) {
				time.Sleep(time.Millisecond)
			}
			if runtime.db.Stats().WaitCount == before {
				observer.cancel()
				_ = reserved.Close()
				<-result
				t.Fatal("callback never entered database/sql pool wait")
			}
			observer.cancel()
			got := <-result
			if err := reserved.Close(); err != nil {
				t.Fatal(err)
			}
			if got.elapsed > whatsAppHistoryCallbackLimit {
				t.Errorf("cancelled %s callback exceeded full bound: elapsed=%s bound=%s outcome=%q", path, got.elapsed, whatsAppHistoryCallbackLimit, got.outcome)
			}
			if got.outcome != whatsAppHistoryDurabilityUnconfirmed {
				t.Errorf("cancelled %s callback outcome = %q, want durability_unconfirmed", path, got.outcome)
			}
			var notices, gaps int
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).Scan(&notices); err != nil {
				t.Fatal(err)
			}
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_gap WHERE account_id=?`, accountID).Scan(&gaps); err != nil {
				t.Fatal(err)
			}
			if notices != 0 || gaps != 0 {
				t.Fatalf("post-cancellation fixture state has notices=%d gaps=%d", notices, gaps)
			}
		})
	}
}

func TestWhatsAppHistoryCallbackCommitFailureIsDurabilityUnconfirmed(t *testing.T) {
	for _, path := range []string{"enqueue", "gap"} {
		t.Run(path, func(t *testing.T) {
			accountID := "60123456839"
			runtime, source, observer := newWhatsAppHistoryObserverFixture(t, accountID)
			if _, err := runtime.db.ExecContext(context.Background(), `CREATE TABLE test_history_commit_parent (id TEXT PRIMARY KEY)`); err != nil {
				t.Fatal(err)
			}
			if _, err := runtime.db.ExecContext(context.Background(), `CREATE TABLE test_history_commit_failure (parent_id TEXT NOT NULL REFERENCES test_history_commit_parent(id) DEFERRABLE INITIALLY DEFERRED)`); err != nil {
				t.Fatal(err)
			}
			trigger := `CREATE TRIGGER test_history_commit_failure_trigger AFTER INSERT ON local_whatsapp_history_notice BEGIN INSERT INTO test_history_commit_failure(parent_id) VALUES(1); END`
			if path == "gap" {
				trigger = `CREATE TRIGGER test_history_commit_failure_trigger AFTER INSERT ON local_whatsapp_history_gap BEGIN INSERT INTO test_history_commit_failure(parent_id) VALUES(1); END`
			}
			if _, err := runtime.db.ExecContext(context.Background(), trigger); err != nil {
				t.Fatal(err)
			}
			event := validWhatsAppHistoryEvent(accountID, "commit-failure")
			if path == "gap" {
				event.Message.GetProtocolMessage().GetHistorySyncNotification().InitialHistBootstrapInlinePayload = []byte{}
			}
			started := time.Now()
			got := source.handleWhatsAppHistoryEvent(observer, event)
			elapsed := time.Since(started)
			if elapsed > whatsAppHistoryCallbackLimit {
				t.Errorf("%s callback exceeded full bound on commit failure: elapsed=%s bound=%s", path, elapsed, whatsAppHistoryCallbackLimit)
			}
			if got != whatsAppHistoryDurabilityUnconfirmed {
				t.Fatalf("%s callback outcome on deferred foreign-key commit failure = %q, want durability_unconfirmed", path, got)
			}
			var notices, gaps int
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_notice WHERE account_id=?`, accountID).Scan(&notices); err != nil {
				t.Fatal(err)
			}
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM local_whatsapp_history_gap WHERE account_id=?`, accountID).Scan(&gaps); err != nil {
				t.Fatal(err)
			}
			var deferredChildren int
			if err := runtime.db.QueryRowContext(context.Background(), `SELECT count(*) FROM test_history_commit_failure`).Scan(&deferredChildren); err != nil {
				t.Fatal(err)
			}
			if notices != 0 || gaps != 0 || deferredChildren != 0 {
				t.Fatalf("post-commit-failure fixture state has notices=%d gaps=%d deferredChildren=%d", notices, gaps, deferredChildren)
			}
		})
	}
}
