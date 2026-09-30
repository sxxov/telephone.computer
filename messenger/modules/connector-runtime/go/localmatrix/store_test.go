package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

func TestLocalEventPersistsAndReplaysWithoutCrossAccountReads(t *testing.T) {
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
			t.Fatal(err)
		}
		return db, store
	}

	db, store := open()
	connectionID := store.ConnectionID()
	message := InboundMessage{
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-1", ReceiverID: "owner-a",
		MessageID: "source-1", PartID: "", RevisionID: "0", SenderID: "peer-1",
		SourceTime: time.Date(2026, 9, 28, 8, 0, 0, 0, time.UTC), Text: "hello",
	}
	firstID, err := store.SaveInbound(ctx, message)
	if err != nil || firstID == "" {
		t.Fatalf("first save: %q, %v", firstID, err)
	}
	secondID, err := store.SaveInbound(ctx, message)
	if err != nil || secondID != firstID {
		t.Fatalf("replay changed event ID: %q, %v", secondID, err)
	}
	message.Text = "conflicting body"
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("same source revision accepted conflicting content")
	}
	message.Text = "hello"
	message.RevisionID = "1"
	message.Text = "edited"
	if _, err := store.SaveInbound(ctx, message); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = open()
	defer db.Close()
	if store.ConnectionID() != connectionID {
		t.Fatal("local connection identity changed across restart")
	}
	events, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 100)
	if err != nil || len(events) != 2 || events[0].EventID != firstID || events[1].EventID == firstID || events[1].Sequence <= events[0].Sequence {
		t.Fatalf("persistent ordered page: %+v, %v", events, err)
	}
	foreign, err := store.ReadEvents(ctx, "whatsapp", "owner-b", 0, 100)
	if err != nil || len(foreign) != 0 {
		t.Fatalf("foreign account page: %+v, %v", foreign, err)
	}
	if _, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, MaxPageEvents+1); err == nil {
		t.Fatal("unbounded page accepted")
	}
	message.RevisionID = "0"
	message.MessageID = "multipart-1"
	message.Text = "image caption"
	message.ReplyToID = "source-1"
	message.PartID = "image-1"
	emptyPart := ""
	message.ReplyToPartID = &emptyPart
	firstPartID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	if replayID, err := store.SaveInbound(ctx, message); err != nil || replayID != firstPartID {
		t.Fatalf("exact part replay changed identity: %q, %v", replayID, err)
	}
	message.PartID = "image-2"
	secondPartID, err := store.SaveInbound(ctx, message)
	if err != nil || secondPartID == firstPartID {
		t.Fatalf("sibling part lost identity: %q, %v", secondPartID, err)
	}
	page, err := store.ReadEvents(ctx, "whatsapp", "owner-a", events[1].Sequence, 100)
	if err != nil || len(page) != 2 || page[0].ReplyToPartID == nil || *page[0].ReplyToPartID != "" {
		t.Fatalf("exact empty reply part was lost: %+v, %v", page, err)
	}
	message.ReplyToPartID = nil
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("unspecified reply part overwrote explicit empty part")
	}
	message.ReplyToID = ""
	message.ReceiverID = "owner-b"
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("receiver/account mismatch accepted")
	}
	message.ReceiverID = "owner-a"
	message.Text = strings.Repeat("x", MaxTextBytes+1)
	if _, err := store.SaveInbound(ctx, message); err == nil {
		t.Fatal("oversized text accepted")
	}
}

func TestObservedAtPreservesFirstObservationAcrossReplayRestartAndAccounts(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "observed-at.db")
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
		Network: "whatsapp", AccountID: "owner-a", PortalID: "shared-chat", ReceiverID: "owner-a",
		MessageID: "source-a", RevisionID: "0", SenderID: "peer-a",
		SourceTime: time.Date(2026, 9, 29, 8, 0, 0, 0, time.FixedZone("source", 8*60*60)), Text: "observed message",
	}
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	firstPage, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(firstPage) != 1 || firstPage[0].ObservedAt == nil {
		t.Fatalf("first observation missing: %+v, %v", firstPage, err)
	}
	firstObservedAt := *firstPage[0].ObservedAt
	_, offset := firstObservedAt.Zone()
	if firstObservedAt.IsZero() || offset != 0 || !firstObservedAt.Equal(firstObservedAt.UTC()) {
		t.Fatalf("first observation is not nonzero UTC: %s", firstObservedAt.Format(time.RFC3339Nano))
	}

	// Give duplicate replay a distinguishable durable value so overwriting it is observable.
	replayObservationAt := firstObservedAt.Add(-time.Second).UTC()
	if _, err := db.ExecContext(ctx,
		`UPDATE local_event SET observed_at=? WHERE event_id=?`,
		replayObservationAt.Format(time.RFC3339Nano), eventID,
	); err != nil {
		t.Fatal(err)
	}
	if replayID, err := store.SaveInbound(ctx, message); err != nil || replayID != eventID {
		t.Fatalf("duplicate changed event identity: %q, %v", replayID, err)
	}
	replayedPage, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(replayedPage) != 1 || replayedPage[0].ObservedAt == nil ||
		!replayedPage[0].ObservedAt.Equal(replayObservationAt) {
		t.Fatalf("duplicate replay replaced observation time: %+v, %v", replayedPage, err)
	}

	foreign := message
	foreign.AccountID = "owner-b"
	foreign.ReceiverID = "owner-b"
	foreign.MessageID = "source-b"
	foreign.Text = "other account message"
	foreignID, err := store.SaveInbound(ctx, foreign)
	if err != nil {
		t.Fatal(err)
	}
	ownerAPage, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(ownerAPage) != 1 || ownerAPage[0].EventID != eventID {
		t.Fatalf("owner A read crossed account scope: %+v, %v", ownerAPage, err)
	}
	ownerBPage, err := store.ReadEvents(ctx, "whatsapp", "owner-b", 0, 10)
	if err != nil || len(ownerBPage) != 1 || ownerBPage[0].EventID != foreignID {
		t.Fatalf("owner B read crossed account scope: %+v, %v", ownerBPage, err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = open()
	defer db.Close()
	restartedPage, err := store.ReadEvents(ctx, "whatsapp", "owner-a", 0, 10)
	if err != nil || len(restartedPage) != 1 || restartedPage[0].ObservedAt == nil ||
		!restartedPage[0].ObservedAt.Equal(replayObservationAt) {
		t.Fatalf("restart did not preserve observation time: %+v, %v", restartedPage, err)
	}
	restartedForeignPage, err := store.ReadEvents(ctx, "whatsapp", "owner-b", 0, 10)
	if err != nil || len(restartedForeignPage) != 1 || restartedForeignPage[0].EventID != foreignID {
		t.Fatalf("restart crossed account scope: %+v, %v", restartedForeignPage, err)
	}
}

func TestReadRecentEventsUsesExclusiveBeforeAndPreservesScopeAndObservation(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "recent-events.db")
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
		Network: "whatsapp", AccountID: "owner-a", PortalID: "chat-a", ReceiverID: "owner-a",
		MessageID: "message-1", RevisionID: "0", SenderID: "peer-a",
		SourceTime: time.Date(2026, 9, 30, 8, 0, 0, 0, time.UTC), Text: "first",
	}
	save := func(proposed InboundMessage) string {
		t.Helper()
		eventID, err := store.SaveInbound(ctx, proposed)
		if err != nil {
			t.Fatal(err)
		}
		return eventID
	}
	legacyEventID := save(message)

	otherAccount := message
	otherAccount.AccountID = "owner-b"
	otherAccount.ReceiverID = "owner-b"
	otherAccount.MessageID = "account-b-message"
	otherAccount.Text = "other account"
	save(otherAccount)

	otherNetwork := message
	otherNetwork.Network = "instagram"
	otherNetwork.MessageID = "instagram-message"
	otherNetwork.Text = "other network"
	save(otherNetwork)

	second := message
	second.MessageID = "message-2"
	second.Text = "to be removed"
	save(second)

	edit := second
	edit.RevisionID = "messenger_ls_edit:2"
	edit.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "2"}
	edit.Text = "edited message"
	save(edit)

	latest := message
	latest.MessageID = "message-3"
	latest.Text = "latest"
	save(latest)

	// Simulate a pre-v5 row; recent reads must preserve its unknown observation time.
	if _, err := db.ExecContext(ctx, `UPDATE local_event SET observed_at=NULL WHERE event_id=?`, legacyEventID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM local_event WHERE message_id=? AND revision_id='0'`, "message-2"); err != nil {
		t.Fatal(err)
	}

	firstPage, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", 0, 1)
	if err != nil || len(firstPage) != 2 {
		t.Fatalf("recent page should return one row plus lookahead: %+v, %v", firstPage, err)
	}
	if firstPage[0].Text != "latest" || firstPage[0].Sequence <= firstPage[1].Sequence {
		t.Fatalf("recent rows are not newest-first: %+v", firstPage)
	}
	if firstPage[1].RevisionID != "messenger_ls_edit:2" || firstPage[1].ObservedAt == nil {
		t.Fatalf("edit observation was not preserved: %+v", firstPage[1])
	}

	// The newest returned row anchors the displayed page's exclusive older cursor.
	before := firstPage[0].Sequence
	newer := message
	newer.MessageID = "message-4"
	newer.Text = "inserted after first page"
	save(newer)
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	db, store = open()
	defer db.Close()
	olderPage, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", before, 10)
	if err != nil || len(olderPage) != 2 {
		t.Fatalf("exclusive older page after restart: %+v, %v", olderPage, err)
	}
	if olderPage[0].RevisionID != "messenger_ls_edit:2" || olderPage[1].Text != "first" {
		t.Fatalf("before cursor included a newer row, lost a gap, or changed order: %+v", olderPage)
	}
	if olderPage[0].Sequence <= olderPage[1].Sequence+1 {
		t.Fatalf("sequence gap was not preserved in recent paging: %+v", olderPage)
	}
	if olderPage[1].ObservedAt != nil {
		t.Fatalf("legacy observation time should remain unknown: %+v", olderPage[1])
	}

	if page, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-b", 0, 10); err != nil ||
		len(page) != 1 || page[0].Text != "other account" {
		t.Fatalf("recent read crossed account scope: %+v, %v", page, err)
	}
	if page, err := store.ReadRecentEvents(ctx, "instagram", "owner-a", 0, 10); err != nil ||
		len(page) != 1 || page[0].Text != "other network" {
		t.Fatalf("recent read crossed network scope: %+v, %v", page, err)
	}
	if page, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", olderPage[1].Sequence, 10); err != nil || len(page) != 0 {
		t.Fatalf("exclusive cursor at oldest event should be empty: %+v, %v", page, err)
	}
	if page, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-c", 0, 10); err != nil || len(page) != 0 {
		t.Fatalf("empty account should return an empty page: %+v, %v", page, err)
	}

	for _, invalid := range []struct {
		network string
		account string
		before  int64
		limit   int
	}{
		{network: "", account: "owner-a", limit: 1},
		{network: "whatsapp", account: "", limit: 1},
		{network: "whatsapp", account: "owner-a", before: -1, limit: 1},
		{network: "whatsapp", account: "owner-a", limit: 0},
		{network: "whatsapp", account: "owner-a", limit: MaxPageEvents + 1},
	} {
		if _, err := store.ReadRecentEvents(ctx, invalid.network, invalid.account, invalid.before, invalid.limit); err == nil {
			t.Fatalf("invalid recent request was accepted: %+v", invalid)
		}
	}
	if _, err := store.ReadRecentEvents(ctx, "whatsapp", "owner-a", 0, MaxPageEvents); err != nil {
		t.Fatalf("maximum bounded recent page rejected: %v", err)
	}
}
