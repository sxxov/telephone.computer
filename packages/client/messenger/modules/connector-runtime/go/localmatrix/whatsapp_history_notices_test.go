package localmatrix

import (
	"context"
	"database/sql"
	"encoding/hex"
	"reflect"
	"strings"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

func historyNoticeFixture(t *testing.T) (*lineageTestFixture, WhatsAppHistoryScope) {
	t.Helper()
	fixture := newLineageTestFixture(t, "account-a")
	epoch, err := fixture.store.RecordFirstWhatsAppLineage(
		fixture.ctx, string(fixture.bridge.ID), string(fixture.login.ID), "attempt-history",
	)
	if err != nil {
		t.Fatal(err)
	}
	return fixture, WhatsAppHistoryScope{AccountID: "account-a", LinkEpoch: epoch, CaptureGeneration: 1}
}

func validWhatsAppHistoryNotice(scope WhatsAppHistoryScope) WhatsAppHistoryObservation {
	return WhatsAppHistoryObservation{
		WhatsAppHistoryScope: scope, SourceNotificationID: "notification-a", DirectPath: "/history/chunk-a",
		MediaKey: [32]byte{1}, FileSHA256: [32]byte{2}, FileEncSHA256: [32]byte{3}, SyncType: 1,
		ObservedAt: time.Date(2026, 10, 5, 1, 2, 3, 4, time.UTC),
	}
}

func TestWhatsAppHistoryNoticeReplayConflictAndFirstRow(t *testing.T) {
	fixture, scope := historyNoticeFixture(t)
	notice := validWhatsAppHistoryNotice(scope)
	result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, notice)
	if err != nil || result != WhatsAppHistoryOutcome("stored") {
		t.Fatalf("first enqueue = %q, %v", result, err)
	}
	var rowID int64
	var observed string
	var digest []byte
	var metadataBytes int64
	query := "SELECT id, observed_at, projection_sha256, metadata_bytes FROM local_whatsapp_history_notice WHERE account_id=? AND source_notification_id=?"
	if err := fixture.db.QueryRow(query, scope.AccountID, notice.SourceNotificationID).Scan(&rowID, &observed, &digest, &metadataBytes); err != nil {
		t.Fatal(err)
	}

	// Capture generation and observation time are excluded from replay identity.
	replay := notice
	replay.CaptureGeneration++
	replay.ObservedAt = replay.ObservedAt.Add(time.Hour)
	result, err = fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, replay)
	if err != nil || result != WhatsAppHistoryOutcome("duplicate") {
		t.Fatalf("replay = %q, %v", result, err)
	}
	var gotID int64
	var gotObserved string
	var gotDigest []byte
	var gotBytes int64
	if err := fixture.db.QueryRow(query, scope.AccountID, notice.SourceNotificationID).Scan(&gotID, &gotObserved, &gotDigest, &gotBytes); err != nil {
		t.Fatal(err)
	}
	if gotID != rowID || gotObserved != observed || string(gotDigest) != string(digest) || gotBytes != metadataBytes {
		t.Fatal("duplicate changed the first row")
	}

	conflict := replay
	conflict.MediaKey[0]++
	result, err = fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, conflict)
	if err != nil || result != WhatsAppHistoryOutcome("conflict") {
		t.Fatalf("conflict = %q, %v", result, err)
	}
	var count int
	if err := fixture.db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_notice WHERE account_id=?", scope.AccountID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("notice count=%d err=%v", count, err)
	}
	var gap int64
	if err := fixture.db.QueryRow("SELECT observed_count FROM local_whatsapp_history_gap WHERE account_id=? AND link_epoch=? AND reason='identity_conflict'", scope.AccountID, scope.LinkEpoch).Scan(&gap); err != nil || gap != 1 {
		t.Fatalf("conflict gap=%d err=%v", gap, err)
	}
}

func TestWhatsAppHistoryNoticeInputBounds(t *testing.T) {
	fixture, scope := historyNoticeFixture(t)
	base := validWhatsAppHistoryNotice(scope)
	invalid := base
	invalid.SourceNotificationID = ""
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, invalid); err == nil {
		t.Fatal("empty notification ID accepted")
	}
	invalid = base
	invalid.SourceNotificationID = string(make([]byte, 257))
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, invalid); err == nil {
		t.Fatal("oversized notification ID accepted")
	}
	invalid = base
	invalid.DirectPath = ""
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, invalid); err == nil {
		t.Fatal("empty path accepted")
	}
	invalid = base
	invalid.SyncType = 7
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, invalid); err == nil {
		t.Fatal("control sync type accepted")
	}
	invalid = base
	zero := uint64(0)
	invalid.FileLength = &zero
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, invalid); err == nil {
		t.Fatal("zero file length accepted")
	}
	var count int
	if err := fixture.db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_notice WHERE account_id=?", scope.AccountID).Scan(&count); err != nil || count != 0 {
		t.Fatalf("invalid inputs left rows=%d err=%v", count, err)
	}
}

func TestWhatsAppHistoryNoticeRetains64RowsThenRecordsQueueFull(t *testing.T) {
	fixture, scope := historyNoticeFixture(t)
	var first WhatsAppHistoryObservation
	for i := 0; i < 64; i++ {
		notice := validWhatsAppHistoryNotice(scope)
		notice.SourceNotificationID = "quota-row-" + time.Unix(int64(i), 0).UTC().Format("150405")
		if i == 0 {
			first = notice
		}
		if result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, notice); err != nil || result != WhatsAppHistoryStored {
			t.Fatalf("row %d outcome=%q err=%v", i+1, result, err)
		}
	}
	var firstID int64
	var firstObserved string
	var firstDigest []byte
	var firstSize int64
	const rowQuery = "SELECT id, observed_at, projection_sha256, metadata_bytes FROM local_whatsapp_history_notice WHERE account_id=? AND source_notification_id=?"
	if err := fixture.db.QueryRow(rowQuery, scope.AccountID, first.SourceNotificationID).Scan(&firstID, &firstObserved, &firstDigest, &firstSize); err != nil {
		t.Fatal(err)
	}
	first.CaptureGeneration++
	first.ObservedAt = first.ObservedAt.Add(time.Hour)
	if result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, first); err != nil || result != WhatsAppHistoryDuplicate {
		t.Fatalf("exact duplicate at full quota outcome=%q err=%v", result, err)
	}
	var duplicateID int64
	var duplicateObserved string
	var duplicateDigest []byte
	var duplicateSize int64
	if err := fixture.db.QueryRow(rowQuery, scope.AccountID, first.SourceNotificationID).Scan(&duplicateID, &duplicateObserved, &duplicateDigest, &duplicateSize); err != nil {
		t.Fatal(err)
	}
	if duplicateID != firstID || duplicateObserved != firstObserved || !reflect.DeepEqual(duplicateDigest, firstDigest) || duplicateSize != firstSize {
		t.Fatal("full-quota duplicate changed first row")
	}
	var count int
	if err := fixture.db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_notice WHERE account_id=?", scope.AccountID).Scan(&count); err != nil || count != 64 {
		t.Fatalf("64-row quota count=%d err=%v", count, err)
	}
	probe := validWhatsAppHistoryNotice(scope)
	probe.SourceNotificationID = "quota-row-65"
	if result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, probe); err != nil || result != WhatsAppHistoryKnownGap {
		t.Fatalf("65th enqueue outcome=%q err=%v", result, err)
	}
	var gaps int
	if err := fixture.db.QueryRow("SELECT observed_count FROM local_whatsapp_history_gap WHERE account_id=? AND link_epoch=? AND reason='queue_full'", scope.AccountID, scope.LinkEpoch).Scan(&gaps); err != nil || gaps != 1 {
		t.Fatalf("queue_full count=%d err=%v", gaps, err)
	}
}

func TestWhatsAppHistoryNoticeCanonicalDigestAndMetadataGolden(t *testing.T) {
	account := "acct-α"
	encHandle := "handle-é"
	fileLength := uint64(123456)
	chunkOrder := uint32(0)
	progress := uint32(37)
	oldest := int64(-1)
	originalID := "orig-消息"
	notice := WhatsAppHistoryObservation{
		WhatsAppHistoryScope: WhatsAppHistoryScope{
			AccountID: account, LinkEpoch: "0123456789abcdef0123456789abcdef0123456789abcdef", CaptureGeneration: 7,
		},
		SourceNotificationID: "notif-001", DirectPath: "/v1/media/path",
		EncHandle: &encHandle, FileLength: &fileLength, SyncType: 2,
		ChunkOrder: &chunkOrder, Progress: &progress, OldestMessageSeconds: &oldest,
		OriginalMessageID: &originalID,
		ObservedAt:        time.Date(2026, 10, 5, 1, 2, 3, 4, time.UTC),
	}
	for i := range notice.MediaKey {
		notice.MediaKey[i] = byte(i)
		notice.FileSHA256[i] = byte(i + 32)
		notice.FileEncSHA256[i] = byte(i + 64)
	}
	// Upgrade 017 renamed the owner in this preimage to @owner:telephone.computer.local.
	const wantDigest = "3201c501eae89dfcefb67cc4ccb6c03e2c39312de36ad13d6a7853d091d1d537"
	digest, size, observed, err := whatsAppHistoryProjection(notice)
	if err != nil {
		t.Fatalf("canonical projection rejected vector: %v", err)
	}
	if got := hex.EncodeToString(digest[:]); got != wantDigest {
		t.Fatalf("canonical digest = %s, want %s", got, wantDigest)
	}
	if size != 354 {
		t.Fatalf("metadata bytes = %d, want 354 from UTF-8 text bytes plus fixed-width fields", size)
	}
	if observed != "2026-10-05T01:02:03.000000004Z" {
		t.Fatalf("canonical timestamp = %q", observed)
	}

	fixture, scope := historyNoticeFixture(t)
	// The persisted SQL row is also checked against the independently counted text and fixed-width fields.
	notice.WhatsAppHistoryScope = scope
	notice.SourceNotificationID = "golden-persisted"
	if result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, notice); err != nil || result != WhatsAppHistoryStored {
		t.Fatalf("persist golden projection = %q, %v", result, err)
	}
	var persistedPath, persistedHandle, persistedOriginal, persistedObserved string
	var persistedSize int64
	var persistedKey, persistedHash, persistedEncHash []byte
	var persistedFileLength, persistedChunk, persistedProgress, persistedOldest sql.NullInt64
	var persistedSync int32
	err = fixture.db.QueryRow(`SELECT direct_path, media_key, file_sha256, file_enc_sha256, enc_handle, file_length,
		sync_type, chunk_order, progress, oldest_message_seconds, original_message_id, metadata_bytes, observed_at
		FROM local_whatsapp_history_notice WHERE account_id=? AND source_notification_id=?`, scope.AccountID, notice.SourceNotificationID).Scan(
		&persistedPath, &persistedKey, &persistedHash, &persistedEncHash, &persistedHandle, &persistedFileLength,
		&persistedSync, &persistedChunk, &persistedProgress, &persistedOldest, &persistedOriginal, &persistedSize, &persistedObserved,
	)
	if err != nil {
		t.Fatal(err)
	}
	if persistedPath != "/v1/media/path" || persistedHandle != encHandle || persistedOriginal != originalID || persistedSync != 2 ||
		persistedFileLength.Int64 != 123456 || persistedChunk.Int64 != 0 || persistedProgress.Int64 != 37 || persistedOldest.Int64 != -1 ||
		!reflect.DeepEqual(persistedKey, notice.MediaKey[:]) || !reflect.DeepEqual(persistedHash, notice.FileSHA256[:]) || !reflect.DeepEqual(persistedEncHash, notice.FileEncSHA256[:]) {
		t.Fatal("persisted metadata values differ from the canonical projection")
	}
	// Recompute the stored row byte total from the Plan041 text and fixed-width formula.
	wantSize := int64(128 + 40 + 12 + len("whatsapp") + len(OwnerID) + len(scope.AccountID) + len(scope.LinkEpoch) +
		len(notice.SourceNotificationID) + len("/v1/media/path") + len(encHandle) + len(originalID) + len(persistedObserved) + len("pending"))
	if persistedSize != wantSize || persistedSize > 65_536 || strings.ContainsRune(persistedObserved, '\x00') {
		t.Fatalf("persisted metadata bytes=%d want=%d observed=%q", persistedSize, wantSize, persistedObserved)
	}
	if persistedObserved != "2026-10-05T01:02:03.000000004Z" {
		t.Fatalf("persisted timestamp=%q", persistedObserved)
	}
}

func TestWhatsAppHistoryNoticeExplicitGapReasonsAndOverflow(t *testing.T) {
	fixture, scope := historyNoticeFixture(t)
	now := time.Date(2026, 10, 5, 1, 2, 3, 4, time.UTC)
	for _, reason := range []WhatsAppHistoryGapReason{WhatsAppHistoryGapInlinePayload, WhatsAppHistoryGapInvalidMetadata, WhatsAppHistoryGapMetadataOverLimit} {
		if err := fixture.store.RecordWhatsAppHistoryGap(fixture.ctx, scope, reason, now); err != nil {
			t.Fatalf("record %s: %v", reason, err)
		}
	}
	for _, reason := range []WhatsAppHistoryGapReason{"queue_full", "identity_conflict", "unknown"} {
		if err := fixture.store.RecordWhatsAppHistoryGap(fixture.ctx, scope, reason, now); err == nil {
			t.Fatalf("accepted Store-owned or unknown reason %q", reason)
		}
	}
	if _, err := fixture.db.Exec("UPDATE local_whatsapp_history_gap SET observed_count=9223372036854775807 WHERE account_id=? AND link_epoch=? AND reason='inline_payload'", scope.AccountID, scope.LinkEpoch); err != nil {
		t.Fatal(err)
	}
	if err := fixture.store.RecordWhatsAppHistoryGap(fixture.ctx, scope, WhatsAppHistoryGapInlinePayload, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var count int64
	var overflow int
	if err := fixture.db.QueryRow("SELECT observed_count, count_overflow FROM local_whatsapp_history_gap WHERE account_id=? AND link_epoch=? AND reason='inline_payload'", scope.AccountID, scope.LinkEpoch).Scan(&count, &overflow); err != nil || count != int64(^uint64(0)>>1) || overflow != 1 {
		t.Fatalf("gap=(%d,%d), err=%v", count, overflow, err)
	}
}

func TestWhatsAppHistoryNoticeOptionalPresenceChangesCanonicalReplay(t *testing.T) {
	fixture, scope := historyNoticeFixture(t)
	base := validWhatsAppHistoryNotice(scope)
	zero := uint64(0)
	if _, _, _, err := whatsAppHistoryProjection(base); err != nil {
		t.Fatalf("nil optional projection: %v", err)
	}
	present := base
	present.FileLength = &zero
	if _, _, _, err := whatsAppHistoryProjection(present); err == nil {
		t.Fatal("present zero file length passed metadata validation")
	}
	zero = 1
	present.FileLength = &zero
	d1, _, _, err := whatsAppHistoryProjection(base)
	if err != nil {
		t.Fatal(err)
	}
	d2, _, _, err := whatsAppHistoryProjection(present)
	if err != nil {
		t.Fatal(err)
	}
	if d1 == d2 {
		t.Fatal("nil and present file length had one canonical digest")
	}
	base.SourceNotificationID = "optional-presence"
	present.SourceNotificationID = base.SourceNotificationID
	if result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, base); err != nil || result != WhatsAppHistoryStored {
		t.Fatalf("nil optional enqueue=%q, %v", result, err)
	}
	if result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, present); err != nil || result != WhatsAppHistoryConflict {
		t.Fatalf("present optional enqueue=%q, %v", result, err)
	}
}

func TestWhatsAppHistoryNoticeOptionalOriginalMessageIDWireSemantics(t *testing.T) {
	fixture, scope := historyNoticeFixture(t)
	base := validWhatsAppHistoryNotice(scope)
	base.SourceNotificationID = "optional-original"
	var nullable int
	var stored sql.NullString
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, base); err != nil {
		t.Fatalf("nil optional enqueue: %v", err)
	}
	if err := fixture.db.QueryRow("SELECT original_message_id IS NULL, original_message_id FROM local_whatsapp_history_notice WHERE account_id=? AND source_notification_id=?", scope.AccountID, base.SourceNotificationID).Scan(&nullable, &stored); err != nil {
		t.Fatal(err)
	}
	if nullable != 1 || stored.Valid {
		t.Fatalf("nil optional stored as null=%d valid=%v value=%q", nullable, stored.Valid, stored.String)
	}
	base.SourceNotificationID = "optional-original-empty"
	empty := ""
	base.OriginalMessageID = &empty
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, base); err != nil {
		t.Fatalf("present-empty optional enqueue: %v", err)
	}
	if err := fixture.db.QueryRow("SELECT original_message_id IS NULL, original_message_id FROM local_whatsapp_history_notice WHERE account_id=? AND source_notification_id=?", scope.AccountID, base.SourceNotificationID).Scan(&nullable, &stored); err != nil {
		t.Fatal(err)
	}
	if nullable != 0 || !stored.Valid || stored.String != "" {
		t.Fatalf("present-empty optional stored as null=%d valid=%v value=%q", nullable, stored.Valid, stored.String)
	}
	digestQuery := "SELECT projection_sha256 FROM local_whatsapp_history_notice WHERE account_id=? AND source_notification_id=?"
	var emptyDigest []byte
	if err := fixture.db.QueryRow(digestQuery, scope.AccountID, base.SourceNotificationID).Scan(&emptyDigest); err != nil {
		t.Fatal(err)
	}
	result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, base)
	if err != nil || result != WhatsAppHistoryDuplicate {
		t.Fatalf("exact empty replay=%q err=%v", result, err)
	}
	changed := base
	changedValue := "changed-original"
	changed.OriginalMessageID = &changedValue
	result, err = fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, changed)
	if err != nil || result != WhatsAppHistoryConflict {
		t.Fatalf("changed optional replay=%q err=%v", result, err)
	}
	var retained sql.NullString
	var retainedDigest []byte
	if err := fixture.db.QueryRow("SELECT original_message_id, projection_sha256 FROM local_whatsapp_history_notice WHERE account_id=? AND source_notification_id=?", scope.AccountID, base.SourceNotificationID).Scan(&retained, &retainedDigest); err != nil {
		t.Fatal(err)
	}
	if !retained.Valid || retained.String != "" || !reflect.DeepEqual(retainedDigest, emptyDigest) {
		t.Fatal("conflicting optional value replaced the first empty string")
	}
	var nilDigest []byte
	if err := fixture.db.QueryRow(digestQuery, scope.AccountID, "optional-original").Scan(&nilDigest); err != nil {
		t.Fatal(err)
	}
	if reflect.DeepEqual(emptyDigest, nilDigest) {
		t.Fatal("nil and present-empty original message IDs shared a digest")
	}

	valid256 := strings.Repeat("界", 85) + "a" // 255 + 1 UTF-8 bytes
	if len(valid256) != 256 {
		t.Fatalf("test boundary is %d bytes", len(valid256))
	}
	valid := base
	valid.SourceNotificationID = "optional-original-256"
	valid.OriginalMessageID = &valid256
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, valid); err != nil {
		t.Fatalf("256 UTF-8 byte value rejected: %v", err)
	}
	invalidCases := []struct {
		name  string
		value string
	}{
		{name: "257 UTF-8 bytes", value: strings.Repeat("界", 85) + "ab"},
		{name: "invalid UTF-8", value: string([]byte{0xff})},
		{name: "embedded NUL", value: "before\x00after"},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			invalid := validWhatsAppHistoryNotice(scope)
			invalid.SourceNotificationID = "invalid-original-" + tc.name
			invalid.OriginalMessageID = &tc.value
			if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, invalid); err == nil {
				t.Fatal("invalid optional string accepted")
			}
		})
	}
}

func TestWhatsAppHistoryNoticeAccountSeparationAndPhysical65thSentinel(t *testing.T) {
	fixture, scopeA := historyNoticeFixture(t)
	user, err := fixture.bridge.GetUserByMXID(fixture.ctx, OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	loginB, err := user.NewLogin(fixture.ctx, &database.UserLogin{ID: networkid.UserLoginID("account-b")}, &bridgev2.NewLoginParams{
		LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
			login.Client = &queueSendFixtureAPI{}
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	epochB, err := fixture.store.RecordFirstWhatsAppLineage(fixture.ctx, string(fixture.bridge.ID), string(loginB.ID), "attempt-account-b")
	if err != nil {
		t.Fatal(err)
	}
	scopeB := WhatsAppHistoryScope{AccountID: "account-b", LinkEpoch: epochB, CaptureGeneration: 1}
	for _, scope := range []WhatsAppHistoryScope{scopeA, scopeB} {
		notice := validWhatsAppHistoryNotice(scope)
		notice.SourceNotificationID = "same-notification-id"
		if result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, notice); err != nil || result != WhatsAppHistoryStored {
			t.Fatalf("account %s enqueue=%q, %v", scope.AccountID, result, err)
		}
	}
	for _, account := range []string{scopeA.AccountID, scopeB.AccountID} {
		var count int
		if err := fixture.db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_notice WHERE account_id=? AND source_notification_id='same-notification-id'", account).Scan(&count); err != nil || count != 1 {
			t.Fatalf("account %s rows=%d err=%v", account, count, err)
		}
	}
	// A malformed physical queue with a 65th row is corruption, not a normal known-gap outcome.
	for i := 0; i < 65; i++ {
		notice := validWhatsAppHistoryNotice(scopeB)
		notice.SourceNotificationID = "sentinel-" + string(rune('A'+i))
		if _, err := fixture.db.Exec(`INSERT INTO local_whatsapp_history_notice(network,owner_id,account_id,link_epoch,capture_generation,source_notification_id,direct_path,media_key,file_sha256,file_enc_sha256,sync_type,metadata_bytes,projection_sha256,observed_at,state)
			VALUES('whatsapp', '@owner:telephone.computer.local', ?, ?, 1, ?, '/sentinel', zeroblob(32), zeroblob(32), zeroblob(32), 1, 1, zeroblob(32), '2026-10-05T01:02:03.000000004Z', 'pending')`, scopeB.AccountID, scopeB.LinkEpoch, notice.SourceNotificationID); err != nil {
			t.Fatalf("insert sentinel row %d: %v", i+1, err)
		}
	}
	probe := validWhatsAppHistoryNotice(scopeB)
	probe.SourceNotificationID = "sentinel-probe"
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, probe); err == nil {
		t.Fatal("physical 65th row did not fail closed")
	}
	if err := fixture.store.RecordWhatsAppHistoryGap(fixture.ctx, scopeB, WhatsAppHistoryGapInlinePayload, probe.ObservedAt); err == nil {
		t.Fatal("explicit gap accepted an account with the 65th-row corruption sentinel")
	}
	var gapRows int
	if err := fixture.db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_gap WHERE account_id=?", scopeB.AccountID).Scan(&gapRows); err != nil || gapRows != 0 {
		t.Fatalf("corrupt queue gap rows=%d err=%v", gapRows, err)
	}
}

func TestWhatsAppHistoryNoticeSurvivesRestartAndLineageErasure(t *testing.T) {
	fixture, scope := historyNoticeFixture(t)
	notice := validWhatsAppHistoryNotice(scope)
	if result, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, notice); err != nil || result != WhatsAppHistoryStored {
		t.Fatalf("enqueue=%q, %v", result, err)
	}
	path := fixture.path
	if err := fixture.db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	db.SetMaxOpenConns(1)
	if _, err := NewStore(context.Background(), db); err != nil {
		t.Fatalf("restart Store: %v", err)
	}
	var count int
	if err := db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_notice WHERE account_id=?", scope.AccountID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("restart rows=%d err=%v", count, err)
	}
	if _, err := db.Exec("DELETE FROM local_account_lineage WHERE network='whatsapp' AND account_id=? AND epoch=?", scope.AccountID, scope.LinkEpoch); err != nil {
		t.Fatalf("erase lineage: %v", err)
	}
	if err := db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_notice WHERE account_id=?", scope.AccountID).Scan(&count); err != nil || count != 0 {
		t.Fatalf("erasure rows=%d err=%v", count, err)
	}
}

func TestWhatsAppHistoryNoticeRejectsChangedLineage(t *testing.T) {
	fixture, scope := historyNoticeFixture(t)
	stale := scope
	stale.LinkEpoch = "000000000000000000000000000000000000000000000000"
	if _, err := fixture.store.EnqueueWhatsAppHistoryNotice(fixture.ctx, validWhatsAppHistoryNotice(stale)); err == nil {
		t.Fatal("stale lineage notice accepted")
	}
	if err := fixture.store.RecordWhatsAppHistoryGap(fixture.ctx, stale, WhatsAppHistoryGapInvalidMetadata, time.Now().UTC()); err == nil {
		t.Fatal("stale lineage gap accepted")
	}
	var notices, gaps int
	if err := fixture.db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_notice WHERE account_id=?", scope.AccountID).Scan(&notices); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.QueryRow("SELECT COUNT(*) FROM local_whatsapp_history_gap WHERE account_id=?", scope.AccountID).Scan(&gaps); err != nil {
		t.Fatal(err)
	}
	if notices != 0 || gaps != 0 {
		t.Fatalf("stale writes notices=%d gaps=%d", notices, gaps)
	}
}
