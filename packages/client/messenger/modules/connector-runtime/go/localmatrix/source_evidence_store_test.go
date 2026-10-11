package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

func TestSourceEditEvidencePersistsAtomicallyAndRejectsReplayConflicts(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "evidence.db")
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
		Network: "facebook_messenger", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
		MessageID: "source-a", PartID: "", RevisionID: "messenger_ls_edit:2", SenderID: "peer-a",
		SourceTime: time.Date(2026, 9, 29, 0, 0, 0, 0, time.UTC), Text: "edited",
		SourceEvidence: &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"},
	}
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	if replay, err := store.SaveInbound(ctx, message); err != nil || replay != eventID {
		t.Fatalf("exact evidence replay = %q, %v", replay, err)
	}
	message.Text = "conflicting edit"
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("same source edit count accepted a conflicting body")
	}
	message.Text = "edited"
	message.SourceEvidence = nil
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("replay stripped durable source edit evidence")
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, store = open()
	defer db.Close()
	message.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}
	if replay, err := store.SaveInbound(ctx, message); err != nil || replay != eventID {
		t.Fatalf("restart evidence replay = %q, %v", replay, err)
	}
	var family, token string
	if err := db.QueryRowContext(ctx, `SELECT family, token FROM local_source_evidence WHERE event_id=?`, eventID).Scan(&family, &token); err != nil || family != "messenger_ls_edit" || token != "2" {
		t.Fatalf("persisted source evidence = %q, %q, %v", family, token, err)
	}

	legacy := message
	legacy.MessageID = "legacy-a"
	legacy.SourceEvidence = nil
	if _, err := store.SaveInbound(ctx, legacy); err != nil {
		t.Fatal(err)
	}
	legacy.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}
	if _, err := store.SaveInbound(ctx, legacy); err == nil {
		t.Fatal("existing local observation was retroactively assigned source evidence")
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_source_evidence`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("conflicting replays changed evidence count: %d, %v", count, err)
	}
}

func TestOriginalMessageAtExactReplayEnrichesUnknownOnceAndPreservesFirstObservation(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "original-time.db")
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
	sourceTime := time.Date(2026, 9, 29, 8, 0, 0, 123456789, time.UTC)
	message := InboundMessage{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
		MessageID: "source-a", RevisionID: "0", SenderID: "peer-a",
		SourceTime: sourceTime, Text: "ordinary WhatsApp message",
	}
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	var sequence int64
	var observedAt string
	if err := db.QueryRowContext(ctx, `SELECT sequence,observed_at FROM local_event WHERE event_id=?`, eventID).
		Scan(&sequence, &observedAt); err != nil {
		t.Fatal(err)
	}

	known := sourceTime
	changedBody := message
	changedBody.Text = "conflicting body"
	changedBody.OriginalMessageAt = &known
	if _, err := store.SaveInbound(ctx, changedBody); err == nil {
		t.Fatal("changed body enriched original-message time before replay validation")
	}
	var originalMessageAt sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT original_message_at FROM local_event WHERE event_id=?`, eventID).
		Scan(&originalMessageAt); err != nil || originalMessageAt.Valid {
		t.Fatalf("rejected body changed unknown original time: %v, %v", originalMessageAt, err)
	}

	message.OriginalMessageAt = &known
	if replayID, err := store.SaveInbound(ctx, message); err != nil || replayID != eventID {
		t.Fatalf("first-known exact replay = %q, %v", replayID, err)
	}
	forward, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(forward) != 1 || forward[0].EventID != eventID ||
		forward[0].OriginalMessageAt == nil || !forward[0].OriginalMessageAt.Equal(sourceTime) ||
		forward[0].Sequence != sequence {
		t.Fatalf("forward read lost enriched original time: %+v, %v", forward, err)
	}
	recent, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(recent) != 1 || recent[0].EventID != eventID ||
		recent[0].OriginalMessageAt == nil || !recent[0].OriginalMessageAt.Equal(sourceTime) {
		t.Fatalf("recent read lost enriched original time: %+v, %v", recent, err)
	}

	// A replay without the stronger observation preserves it, and the same instant is idempotent.
	message.OriginalMessageAt = nil
	if replayID, err := store.SaveInbound(ctx, message); err != nil || replayID != eventID {
		t.Fatalf("missing-time replay changed identity: %q, %v", replayID, err)
	}
	sameInstant := sourceTime.In(time.FixedZone("source", 8*60*60))
	message.OriginalMessageAt = &sameInstant
	if replayID, err := store.SaveInbound(ctx, message); err != nil || replayID != eventID {
		t.Fatalf("same-instant replay changed identity: %q, %v", replayID, err)
	}

	conflicting := sourceTime.Add(time.Nanosecond)
	message.OriginalMessageAt = &conflicting
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("conflicting known original time was accepted")
	}
	var storedOriginal string
	var storedSequence int64
	var storedObservedAt, storedSourceTime, storedText string
	if err := db.QueryRowContext(ctx, `SELECT sequence,observed_at,source_time,text,original_message_at
		FROM local_event WHERE event_id=?`, eventID).Scan(
		&storedSequence, &storedObservedAt, &storedSourceTime, &storedText, &storedOriginal); err != nil {
		t.Fatal(err)
	}
	if storedOriginal != sourceTime.UTC().Format(time.RFC3339Nano) || storedSequence != sequence ||
		storedObservedAt != observedAt || storedSourceTime != sourceTime.Format(time.RFC3339Nano) ||
		storedText != "ordinary WhatsApp message" {
		t.Fatalf("enrichment changed durable payload: sequence=%d observed=%q source=%q text=%q original=%q",
			storedSequence, storedObservedAt, storedSourceTime, storedText, storedOriginal)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = open()
	defer db.Close()
	restarted, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(restarted) != 1 || restarted[0].OriginalMessageAt == nil ||
		!restarted[0].OriginalMessageAt.Equal(sourceTime) || restarted[0].Sequence != sequence {
		t.Fatalf("restart did not preserve original-time enrichment: %+v, %v", restarted, err)
	}
}

func TestOriginalMessageAtRejectsUnsupportedScopeAndMalformedStoredValue(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "evidence-scope.db"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	store, err := NewStore(ctx, db)
	if err != nil {
		db.Close()
		t.Fatal(err)
	}
	defer db.Close()
	sourceTime := time.Date(2026, 9, 29, 8, 0, 0, 321654987, time.UTC)
	known := sourceTime
	mismatchedTime := sourceTime.Add(time.Nanosecond)
	base := InboundMessage{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
		MessageID: "valid", RevisionID: "0", SenderID: "peer-a",
		SourceTime: sourceTime, Text: "ordinary", OriginalMessageAt: &known,
	}
	invalid := []InboundMessage{
		{Network: "instagram", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
			MessageID: "other-network", RevisionID: "0", SenderID: "peer-a", SourceTime: sourceTime,
			Text: "other network", OriginalMessageAt: &known},
		{Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
			MessageID: "edited-revision", RevisionID: "1", SenderID: "peer-a", SourceTime: sourceTime,
			Text: "edit", OriginalMessageAt: &known},
		{Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
			MessageID: "edit-evidence", RevisionID: "messenger_ls_edit:2", SenderID: "peer-a",
			SourceTime: sourceTime, Text: "edit evidence", OriginalMessageAt: &known,
			SourceEvidence: &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}},
		{Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
			MessageID: "mismatched-time", RevisionID: "0", SenderID: "peer-a",
			SourceTime: sourceTime, Text: "wrong source time", OriginalMessageAt: &mismatchedTime},
	}
	for _, message := range invalid {
		if _, err := store.SaveInbound(ctx, message); err == nil {
			t.Fatalf("unsupported original-message evidence accepted: network=%q revision=%q message=%q",
				message.Network, message.RevisionID, message.MessageID)
		}
	}
	if _, err := store.SaveInbound(ctx, base); err != nil {
		t.Fatal(err)
	}
	eventID, err := store.SaveInbound(ctx, InboundMessage{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
		MessageID: "malformed-read", RevisionID: "0", SenderID: "peer-a",
		SourceTime: sourceTime, Text: "malformed stored fixture", OriginalMessageAt: &known,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_event SET original_message_at='not-a-time' WHERE event_id=?`, eventID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10); err == nil {
		t.Fatal("forward read accepted malformed original-message time")
	}
	if _, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", 0, 10); err == nil {
		t.Fatal("recent read accepted malformed original-message time")
	}
}
