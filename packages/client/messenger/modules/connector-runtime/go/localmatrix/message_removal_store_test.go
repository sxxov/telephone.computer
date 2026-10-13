package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"path/filepath"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

func openRemovalTestStore(t *testing.T, path string) (*sql.DB, *Store) {
	t.Helper()
	db, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err := NewStore(context.Background(), db)
	if err != nil {
		db.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db, store
}

func removalTestMessage(messageID, accountID, portalID, partID, text string) InboundMessage {
	return InboundMessage{
		Network: "whatsapp", AccountID: accountID, PortalID: portalID, ReceiverID: accountID,
		MessageID: messageID, PartID: partID, RevisionID: "0", SenderID: "peer-a",
		SourceTime: time.Date(2026, 9, 30, 8, 0, 0, 0, time.UTC),
		Text:       text, MediaHandle: "media-" + messageID + "-" + partID,
	}
}

func removalFor(message InboundMessage, eventID string) InboundRemoval {
	return InboundRemoval{
		Network:       message.Network,
		AccountID:     message.AccountID,
		PortalID:      message.PortalID,
		ReceiverID:    message.ReceiverID,
		MessageID:     message.MessageID,
		PartID:        message.PartID,
		MappedEventID: eventID,
	}
}

func observationCursor(t *testing.T, db *sql.DB) int64 {
	t.Helper()
	var sequence int64
	if err := db.QueryRow(`SELECT last_sequence FROM local_observation_cursor WHERE id=1`).Scan(&sequence); err != nil {
		t.Fatal(err)
	}
	return sequence
}

func localEventSequence(t *testing.T, db *sql.DB, eventID string) int64 {
	t.Helper()
	var sequence int64
	if err := db.QueryRow(`SELECT sequence FROM local_event WHERE event_id=?`, eventID).Scan(&sequence); err != nil {
		t.Fatal(err)
	}
	return sequence
}

func TestRemovalCommitsOneScrubbedParentObservationAndBlocksReplay(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "removal.db")
	db, store := openRemovalTestStore(t, path)
	original := removalTestMessage("message-a", "owner-a", "chat-a", "", "original private text")
	originalID, err := store.SaveInbound(ctx, original)
	if err != nil {
		t.Fatal(err)
	}

	edit := original
	edit.RevisionID = "messenger_ls_edit:2"
	edit.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}
	edit.Text = "edited private text"
	edit.MediaHandle = "edited-media"
	editID, err := store.SaveInbound(ctx, edit)
	if err != nil {
		t.Fatal(err)
	}

	removal := removalFor(edit, editID)
	removalID, err := store.SaveRemoval(ctx, removal)
	if err != nil || removalID == "" || removalID == originalID || removalID == editID {
		t.Fatalf("first removal: id=%q original=%q edit=%q err=%v", removalID, originalID, editID, err)
	}
	sequenceAfterCommit := observationCursor(t, db)
	var removalSequence int64
	var observedAt string
	if err := db.QueryRow(`SELECT sequence,observed_at FROM local_message_removal WHERE event_id=?`, removalID).
		Scan(&removalSequence, &observedAt); err != nil {
		t.Fatal(err)
	}
	if removalSequence != sequenceAfterCommit {
		t.Fatalf("removal sequence=%d cursor=%d", removalSequence, sequenceAfterCommit)
	}

	replayedID, err := store.SaveRemoval(ctx, removal)
	if err != nil || replayedID != removalID || observationCursor(t, db) != sequenceAfterCommit {
		t.Fatalf("removal replay changed identity/sequence: id=%q cursor=%d err=%v", replayedID, observationCursor(t, db), err)
	}
	var replayedAt string
	if err := db.QueryRow(`SELECT observed_at FROM local_message_removal WHERE event_id=?`, removalID).Scan(&replayedAt); err != nil || replayedAt != observedAt {
		t.Fatalf("removal replay changed observation time: %q != %q, %v", replayedAt, observedAt, err)
	}

	for _, inbound := range []InboundMessage{original, edit} {
		if _, err := store.SaveInbound(ctx, inbound); !errors.Is(err, ErrMessageRemoved) {
			t.Fatalf("removed parent accepted old replay: %v", err)
		}
	}
	var scrubbed int
	if err := db.QueryRow(`SELECT COUNT(*) FROM local_event WHERE network='whatsapp' AND account_id='owner-a'
		AND portal_id='chat-a' AND message_id='message-a' AND text='' AND media_handle=''`).Scan(&scrubbed); err != nil || scrubbed != 2 {
		t.Fatalf("all exact-parent revisions were not scrubbed: rows=%d err=%v", scrubbed, err)
	}
	events, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(events) != 1 || !events[0].Removed || events[0].EventID != removalID || events[0].MessageID != original.MessageID {
		t.Fatalf("public read should expose only the removal observation: %+v, %v", events, err)
	}
	if events[0].Text != "" || events[0].MediaHandle != "" || events[0].OriginalMessageAt != nil || events[0].ObservedAt == nil {
		t.Fatalf("removal exposed message content or omitted observation time: %+v", events[0])
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, store = openRemovalTestStore(t, path)
	restartedID, err := store.SaveRemoval(ctx, removal)
	if err != nil || restartedID != removalID {
		t.Fatalf("restart changed removal identity: id=%q want=%q err=%v", restartedID, removalID, err)
	}
	restarted, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(restarted) != 1 || !restarted[0].Removed || restarted[0].EventID != removalID || restarted[0].ObservedAt == nil || !restarted[0].ObservedAt.Equal(*events[0].ObservedAt) {
		t.Fatalf("restart lost removal observation: %+v, %v", restarted, err)
	}
}

func TestMultipartRemovalValidatesMappedPartsAndUsesOneParentSequence(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "multipart-removal.db"))
	first := removalTestMessage("multipart", "owner-a", "chat-a", "caption", "caption text")
	firstID, err := store.SaveInbound(ctx, first)
	if err != nil {
		t.Fatal(err)
	}
	second := first
	second.PartID = "attachment"
	second.Text = "attachment text"
	second.MediaHandle = "attachment-media"
	secondID, err := store.SaveInbound(ctx, second)
	if err != nil {
		t.Fatal(err)
	}
	beforeRemoval := observationCursor(t, db)

	wrongMappings := []InboundRemoval{
		func() InboundRemoval { value := removalFor(first, firstID); value.Network = "instagram"; return value }(),
		func() InboundRemoval { value := removalFor(first, firstID); value.AccountID = "owner-b"; return value }(),
		func() InboundRemoval {
			value := removalFor(first, firstID)
			value.PortalID = "other-chat"
			return value
		}(),
		func() InboundRemoval { value := removalFor(first, firstID); value.ReceiverID = "owner-b"; return value }(),
		func() InboundRemoval {
			value := removalFor(first, firstID)
			value.MessageID = "other-message"
			return value
		}(),
		func() InboundRemoval { value := removalFor(first, firstID); value.PartID = "attachment"; return value }(),
		func() InboundRemoval { value := removalFor(first, secondID); return value }(),
	}
	for _, invalid := range wrongMappings {
		if _, err := store.SaveRemoval(ctx, invalid); err == nil {
			t.Fatalf("invalid mapped target accepted: %+v", invalid)
		}
	}
	if observationCursor(t, db) != beforeRemoval {
		t.Fatal("invalid target attempts allocated observation sequence")
	}
	var rows int
	if err := db.QueryRow(`SELECT COUNT(*) FROM local_message_removal`).Scan(&rows); err != nil || rows != 0 {
		t.Fatalf("invalid targets persisted tombstones: rows=%d err=%v", rows, err)
	}

	firstRemoval, err := store.SaveRemoval(ctx, removalFor(first, firstID))
	if err != nil {
		t.Fatal(err)
	}
	firstSequence := observationCursor(t, db)
	secondRemoval, err := store.SaveRemoval(ctx, removalFor(second, secondID))
	if err != nil || secondRemoval != firstRemoval || observationCursor(t, db) != firstSequence {
		t.Fatalf("second part did not replay the same parent removal: first=%q second=%q cursor=%d err=%v", firstRemoval, secondRemoval, observationCursor(t, db), err)
	}
	if _, err := store.SaveRemoval(ctx, func() InboundRemoval {
		value := removalFor(first, firstID)
		value.MappedEventID = secondID
		return value
	}()); err == nil {
		t.Fatal("removal replay skipped exact mapped-part verification")
	}
	var scrubbed int
	if err := db.QueryRow(`SELECT COUNT(*) FROM local_event WHERE message_id='multipart' AND text='' AND media_handle=''`).Scan(&scrubbed); err != nil || scrubbed != 2 {
		t.Fatalf("multipart parent was not fully scrubbed: rows=%d err=%v", scrubbed, err)
	}
	if _, err := store.SaveInbound(ctx, first); !errors.Is(err, ErrMessageRemoved) {
		t.Fatalf("first part replay escaped parent removal: %v", err)
	}
	if _, err := store.SaveInbound(ctx, second); !errors.Is(err, ErrMessageRemoved) {
		t.Fatalf("second part replay escaped parent removal: %v", err)
	}
}

func TestRemovalLeavesOtherAccountsAndMessagesReadable(t *testing.T) {
	ctx := context.Background()
	_, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "scope-removal.db"))
	removed := removalTestMessage("shared-id", "owner-a", "chat-a", "", "owner A private text")
	removedID, err := store.SaveInbound(ctx, removed)
	if err != nil {
		t.Fatal(err)
	}
	otherMessage := removalTestMessage("other-id", "owner-a", "chat-a", "", "unrelated message")
	if _, err := store.SaveInbound(ctx, otherMessage); err != nil {
		t.Fatal(err)
	}
	otherAccount := removalTestMessage("shared-id", "owner-b", "chat-a", "", "owner B message")
	otherAccountID, err := store.SaveInbound(ctx, otherAccount)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveRemoval(ctx, removalFor(removed, removedID)); err != nil {
		t.Fatal(err)
	}
	ownerA, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(ownerA) != 2 || ownerA[0].Text != "unrelated message" || !ownerA[1].Removed {
		t.Fatalf("owner A removal/read isolation: %+v, %v", ownerA, err)
	}
	ownerB, err := store.ReadEvents(ctx, "whatsapp", "owner-b", 0, 10)
	if err != nil || len(ownerB) != 1 || ownerB[0].EventID != otherAccountID || ownerB[0].Text != "owner B message" {
		t.Fatalf("same source ID in another account was hidden: %+v, %v", ownerB, err)
	}
}

func TestRemovalInsertAndScrubFailuresRollBackTombstoneAndCursor(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "removal-rollback.db"))
	message := removalTestMessage("rollback-message", "owner-a", "chat-a", "", "must remain on rollback")
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	before := observationCursor(t, db)
	removal := removalFor(message, eventID)

	for _, trigger := range []string{
		`CREATE TRIGGER fail_removal_insert BEFORE INSERT ON local_message_removal
			BEGIN SELECT RAISE(ABORT, 'injected removal insert failure'); END`,
		`CREATE TRIGGER fail_removal_scrub BEFORE UPDATE OF text,media_handle ON local_event
			WHEN OLD.message_id='rollback-message' AND NEW.text='' AND NEW.media_handle=''
			BEGIN SELECT RAISE(ABORT, 'injected removal scrub failure'); END`,
	} {
		if _, err := db.ExecContext(ctx, trigger); err != nil {
			t.Fatal(err)
		}
		if _, err := store.SaveRemoval(ctx, removal); err == nil {
			t.Fatal("injected removal transaction failure was ignored")
		}
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM local_message_removal`).Scan(&count); err != nil || count != 0 {
			t.Fatalf("failed transaction left removal row: count=%d err=%v", count, err)
		}
		var text, media string
		if err := db.QueryRow(`SELECT text,media_handle FROM local_event WHERE event_id=?`, eventID).Scan(&text, &media); err != nil || text != message.Text || media != message.MediaHandle {
			t.Fatalf("failed transaction scrubbed local body: text=%q media=%q err=%v", text, media, err)
		}
		if got := observationCursor(t, db); got != before {
			t.Fatalf("failed transaction advanced cursor: got=%d want=%d", got, before)
		}
		if _, err := db.ExecContext(ctx, `DROP TRIGGER IF EXISTS fail_removal_insert`); err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, `DROP TRIGGER IF EXISTS fail_removal_scrub`); err != nil {
			t.Fatal(err)
		}
	}
}

func TestObservationSequenceExhaustionAllowsReplayButRejectsNewWork(t *testing.T) {
	ctx := context.Background()
	{
		db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "inbound-max.db"))
		message := removalTestMessage("max-message", "owner-a", "chat-a", "", "first")
		eventID, err := store.SaveInbound(ctx, message)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, `UPDATE local_observation_cursor SET last_sequence=? WHERE id=1`, int64(math.MaxInt64)); err != nil {
			t.Fatal(err)
		}
		if replayID, err := store.SaveInbound(ctx, message); err != nil || replayID != eventID {
			t.Fatalf("exact replay failed at maximum cursor: %q, %v", replayID, err)
		}
		original := message.SourceTime
		message.OriginalMessageAt = &original
		if replayID, err := store.SaveInbound(ctx, message); err != nil || replayID != eventID {
			t.Fatalf("original-time enrichment failed at maximum cursor: %q, %v", replayID, err)
		}
		newMessage := removalTestMessage("new-at-max", "owner-a", "chat-a", "", "new")
		if _, err := store.SaveInbound(ctx, newMessage); err == nil {
			t.Fatal("new inbound observation succeeded at MaxInt64")
		}
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM local_event`).Scan(&count); err != nil || count != 1 {
			t.Fatalf("exhausted inbound write left row: count=%d err=%v", count, err)
		}
	}
	{
		db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "removal-max.db"))
		removedMessage := removalTestMessage("removed-at-max", "owner-a", "chat-a", "", "removed")
		removedID, err := store.SaveInbound(ctx, removedMessage)
		if err != nil {
			t.Fatal(err)
		}
		newMessage := removalTestMessage("new-removal-at-max", "owner-a", "chat-a", "", "preserve")
		newEventID, err := store.SaveInbound(ctx, newMessage)
		if err != nil {
			t.Fatal(err)
		}
		removal := removalFor(removedMessage, removedID)
		removalID, err := store.SaveRemoval(ctx, removal)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, `UPDATE local_observation_cursor SET last_sequence=? WHERE id=1`, int64(math.MaxInt64)); err != nil {
			t.Fatal(err)
		}
		if replayID, err := store.SaveRemoval(ctx, removal); err != nil || replayID != removalID {
			t.Fatalf("removal replay failed at maximum cursor: %q, %v", replayID, err)
		}
		if _, err := store.SaveRemoval(ctx, removalFor(newMessage, newEventID)); err == nil {
			t.Fatal("new removal succeeded at MaxInt64")
		}
		var count int
		if err := db.QueryRow(`SELECT COUNT(*) FROM local_message_removal`).Scan(&count); err != nil || count != 1 {
			t.Fatalf("exhausted removal write left row: count=%d err=%v", count, err)
		}
		if _, err := store.SaveInbound(ctx, newMessage); err != nil {
			t.Fatalf("unremoved exact replay failed at maximum cursor: %v", err)
		}
	}
}

func TestRemovalPagingUsesSharedForwardAndRecentCursors(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "removal-pages.db"))
	first := removalTestMessage("page-1", "owner-a", "chat-a", "", "first")
	firstID, err := store.SaveInbound(ctx, first)
	if err != nil {
		t.Fatal(err)
	}
	second := removalTestMessage("page-2", "owner-a", "chat-a", "", "removed")
	secondID, err := store.SaveInbound(ctx, second)
	if err != nil {
		t.Fatal(err)
	}
	third := removalTestMessage("page-3", "owner-a", "chat-a", "", "third")
	thirdID, err := store.SaveInbound(ctx, third)
	if err != nil {
		t.Fatal(err)
	}
	messageOnlyRecent, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", 0, 1)
	if err != nil || len(messageOnlyRecent) != 2 || messageOnlyRecent[0].EventID != thirdID || messageOnlyRecent[1].EventID != secondID {
		t.Fatalf("message-only recent n+1 page: %+v, %v", messageOnlyRecent, err)
	}
	firstSequence := localEventSequence(t, db, firstID)
	preRemovalCursor := localEventSequence(t, db, thirdID)
	removalID, err := store.SaveRemoval(ctx, removalFor(second, secondID))
	if err != nil {
		t.Fatal(err)
	}

	forwardMessages, err := store.ReadEvents(ctx, "whatsapp", "owner-a", firstSequence, 1)
	if err != nil || len(forwardMessages) != 1 || forwardMessages[0].EventID != thirdID || forwardMessages[0].Removed {
		t.Fatalf("forward message-only bound: %+v, %v", forwardMessages, err)
	}
	forwardRemoval, err := store.ReadEvents(ctx, "whatsapp", "owner-a", preRemovalCursor, 1)
	if err != nil || len(forwardRemoval) != 1 || !forwardRemoval[0].Removed || forwardRemoval[0].EventID != removalID {
		t.Fatalf("forward removal-only cursor: %+v, %v", forwardRemoval, err)
	}
	mixedForward, err := store.ReadEvents(ctx, "whatsapp", "owner-a", firstSequence, 2)
	if err != nil || len(mixedForward) != 2 || mixedForward[0].EventID != thirdID || mixedForward[1].EventID != removalID {
		t.Fatalf("forward mixed page: %+v, %v", mixedForward, err)
	}
	recent, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", 0, 1)
	if err != nil || len(recent) != 2 || !recent[0].Removed || recent[0].EventID != removalID || recent[1].EventID != thirdID {
		t.Fatalf("recent page should contain one row plus lookahead across message/removal union: %+v, %v", recent, err)
	}
	recentBeforeRemoval, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", preRemovalCursor+1, 10)
	if err != nil || len(recentBeforeRemoval) != 2 || recentBeforeRemoval[0].EventID != thirdID || recentBeforeRemoval[1].EventID != firstID {
		t.Fatalf("exclusive recent cursor should exclude removed source and later tombstone: %+v, %v", recentBeforeRemoval, err)
	}
	removalOnly := removalTestMessage("removal-only", "owner-removal-only", "chat-a", "", "only row")
	removalOnlyID, err := store.SaveInbound(ctx, removalOnly)
	if err != nil {
		t.Fatal(err)
	}
	removalOnlyID, err = store.SaveRemoval(ctx, removalFor(removalOnly, removalOnlyID))
	if err != nil {
		t.Fatal(err)
	}
	secondRemovalOnly := removalTestMessage("removal-only-2", "owner-removal-only", "chat-a", "", "second only row")
	secondRemovalOnlyID, err := store.SaveInbound(ctx, secondRemovalOnly)
	if err != nil {
		t.Fatal(err)
	}
	secondRemovalOnlyID, err = store.SaveRemoval(ctx, removalFor(secondRemovalOnly, secondRemovalOnlyID))
	if err != nil {
		t.Fatal(err)
	}
	forwardRemovalOnly, err := store.ReadEvents(ctx, "whatsapp", "owner-removal-only", 0, 1)
	if err != nil || len(forwardRemovalOnly) != 1 || !forwardRemovalOnly[0].Removed || forwardRemovalOnly[0].EventID != removalOnlyID {
		t.Fatalf("removal-only forward page: %+v, %v", forwardRemovalOnly, err)
	}
	recentRemovalOnly, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-removal-only", 0, 1)
	if err != nil || len(recentRemovalOnly) != 2 || !recentRemovalOnly[0].Removed || recentRemovalOnly[0].EventID != secondRemovalOnlyID || !recentRemovalOnly[1].Removed || recentRemovalOnly[1].EventID != removalOnlyID {
		t.Fatalf("removal-only recent n+1 page: %+v, %v", recentRemovalOnly, err)
	}
	secondRemovalSequence := observationCursor(t, db)
	continuedRemovalOnly, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-removal-only", secondRemovalSequence, 1)
	if err != nil || len(continuedRemovalOnly) != 1 || !continuedRemovalOnly[0].Removed || continuedRemovalOnly[0].EventID != removalOnlyID {
		t.Fatalf("exclusive removal-only recent continuation: %+v, %v", continuedRemovalOnly, err)
	}
}

func TestVersionSixMigrationSeedsRemovalCursorFromAutoincrementHighWater(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "v6-high-water.db")
	db, store := openRemovalTestStore(t, path)
	first := removalTestMessage("high-water-1", "owner-a", "chat-a", "", "one")
	firstID, err := store.SaveInbound(ctx, first)
	if err != nil {
		t.Fatal(err)
	}
	deleted := removalTestMessage("high-water-gap", "owner-a", "chat-a", "", "gap")
	deletedID, err := store.SaveInbound(ctx, deleted)
	if err != nil {
		t.Fatal(err)
	}
	third := removalTestMessage("high-water-3", "owner-a", "chat-a", "", "three")
	thirdID, err := store.SaveInbound(ctx, third)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM local_event WHERE event_id=?`, deletedID); err != nil {
		t.Fatal(err)
	}
	if got := localEventSequence(t, db, thirdID); got != 3 {
		t.Fatalf("fixture event high-water=%d, want 3", got)
	}
	dropSendStatusForLegacyFixture(t, ctx, db)
	if _, err := db.ExecContext(ctx, `DROP INDEX local_whatsapp_history_notice_order; DROP INDEX local_account_lineage_exact_epoch;
		DROP TABLE local_whatsapp_history_notice; DROP TABLE local_whatsapp_history_gap`); err != nil {
		t.Fatalf("remove v15 history metadata from v6 fixture: %v", err)
	}
	dropContextTimeIndexForLegacyFixture(t, ctx, db)
	if _, err := db.ExecContext(ctx, `DROP INDEX local_event_chat_sequence; DROP INDEX local_message_removal_chat_sequence`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `DROP TABLE local_message_removal; DROP TABLE local_observation_cursor`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `ALTER TABLE local_event DROP COLUMN link_epoch; DROP TABLE local_account_lineage`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `DROP TABLE IF EXISTS local_paid_upload_terminal; DROP TABLE IF EXISTS local_paid_upload_member; DROP TABLE IF EXISTS local_paid_upload_batch;
		ALTER TABLE local_paid_prep_member DROP COLUMN upload_disposition;
		DROP TABLE local_paid_prep_member; DROP TABLE local_paid_prep_window; DROP TABLE local_paid_prep_scope; DROP TABLE local_upload_window`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_schema_version SET version=6,compat=6`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = openRemovalTestStore(t, path)
	if got := observationCursor(t, db); got != 3 {
		t.Fatalf("v6 migration cursor=%d, want sqlite_sequence high-water 3", got)
	}
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != 18 {
		t.Fatalf("migrated schema version=%d, %v; want 18", version, err)
	}
	assertLocalSchemaCompatibility(t, ctx, db, 18)
	newMessage := removalTestMessage("high-water-4", "owner-a", "chat-a", "", "four")
	newID, err := store.SaveInbound(ctx, newMessage)
	if err != nil {
		t.Fatal(err)
	}
	if got := localEventSequence(t, db, newID); got != 4 {
		t.Fatalf("new event reused migration gap: sequence=%d, want 4", got)
	}
	removalID, err := store.SaveRemoval(ctx, removalFor(first, firstID))
	if err != nil {
		t.Fatal(err)
	}
	var removalSequence int64
	if err := db.QueryRowContext(ctx, `SELECT sequence FROM local_message_removal WHERE event_id=?`, removalID).Scan(&removalSequence); err != nil || removalSequence != 5 {
		t.Fatalf("removal after migrated gap sequence=%d, %v; want 5", removalSequence, err)
	}
}
