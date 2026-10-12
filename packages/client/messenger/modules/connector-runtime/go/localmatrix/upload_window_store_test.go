package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpenUploadWindowEmptyThenClosesAndReplaysExactInterval(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-empty.db"))
	empty, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0)
	if err != nil || empty != nil {
		t.Fatalf("empty open = %+v, %v; want nil, nil", empty, err)
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_upload_window`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("empty open persisted %d windows, %v", count, err)
	}

	firstMessage := removalTestMessage("message-a", "owner-a", "chat-a", "", "first body")
	firstEventID, err := store.SaveInbound(ctx, firstMessage)
	if err != nil {
		t.Fatal(err)
	}
	first, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0)
	if err != nil || first == nil {
		t.Fatalf("first nonempty open = %+v, %v", first, err)
	}
	if first.AfterSequence != 0 || first.ThroughSequence != 1 || first.MemberCount != 1 || first.LinkEpoch != nil {
		t.Fatalf("unexpected first window: %+v", first)
	}
	if len(first.IdentityDigest) != 64 || strings.Trim(first.IdentityDigest, "0123456789abcdef") != "" {
		t.Fatalf("invalid identity digest: %q", first.IdentityDigest)
	}
	if _, err := store.SaveInbound(ctx, removalTestMessage("message-b", "owner-a", "chat-a", "", "later body")); err != nil {
		t.Fatal(err)
	}
	replayed, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0)
	if err != nil || replayed == nil || *replayed != *first {
		t.Fatalf("exact open replay = %+v, %v; want original %+v", replayed, err, first)
	}
	read, members, err := store.ReadUploadWindow(ctx, "whatsapp", "owner-a", first.ID)
	if err != nil || read != *first || len(members) != 1 || members[0].EventID != firstEventID {
		t.Fatalf("closed window read = %+v, %+v, %v", read, members, err)
	}
}

func TestOpenUploadWindowClosesAtHundredAndUsesLastMemberSequence(t *testing.T) {
	ctx := context.Background()
	_, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-bound.db"))
	for index := 0; index < 101; index++ {
		message := removalTestMessage(fmt.Sprintf("message-%03d", index), "owner-a", "chat-a", "", "body")
		if _, err := store.SaveInbound(ctx, message); err != nil {
			t.Fatalf("save observation %d: %v", index, err)
		}
	}
	first, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0)
	if err != nil || first == nil {
		t.Fatalf("first bounded open = %+v, %v", first, err)
	}
	if first.AfterSequence != 0 || first.ThroughSequence != 100 || first.MemberCount != 100 {
		t.Fatalf("first window did not close on its hundredth member: %+v", first)
	}
	_, firstMembers, err := store.ReadUploadWindow(ctx, "whatsapp", "owner-a", first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(firstMembers) != 100 {
		t.Fatalf("first window has %d members, want 100", len(firstMembers))
	}
	if firstMembers[len(firstMembers)-1].Sequence != 100 {
		t.Fatalf("last member sequence = %d, want 100", firstMembers[len(firstMembers)-1].Sequence)
	}
	last, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", first.ThroughSequence)
	if err != nil || last == nil || last.AfterSequence != 100 || last.ThroughSequence != 101 || last.MemberCount != 1 {
		t.Fatalf("101st observation window = %+v, %v", last, err)
	}
}

func TestUploadWindowListRecoversScopedWindowsAfterRestart(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "upload-recovery.db")
	db, store := openRemovalTestStore(t, path)
	if _, err := store.SaveInbound(ctx, removalTestMessage("message-a", "owner-a", "chat-a", "", "body-a")); err != nil {
		t.Fatal(err)
	}
	first, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0)
	if err != nil || first == nil {
		t.Fatalf("first open = %+v, %v", first, err)
	}
	if _, err := store.SaveInbound(ctx, removalTestMessage("message-b", "owner-a", "chat-a", "", "body-b")); err != nil {
		t.Fatal(err)
	}
	second, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", first.ThroughSequence)
	if err != nil || second == nil {
		t.Fatalf("second open = %+v, %v", second, err)
	}
	connectionID := store.connectionID
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	_, reopened := openRemovalTestStore(t, path)
	if reopened.connectionID != connectionID {
		t.Fatalf("reopened connection ID %q, want %q", reopened.connectionID, connectionID)
	}
	page, err := reopened.ListUploadWindows(ctx, "whatsapp", "owner-a", 0, 1)
	if err != nil || len(page) != 1 || page[0].ID != first.ID {
		t.Fatalf("first recovery page = %+v, %v", page, err)
	}
	page, err = reopened.ListUploadWindows(ctx, "whatsapp", "owner-a", first.ID, 1)
	if err != nil || len(page) != 1 || page[0].ID != second.ID {
		t.Fatalf("second recovery page = %+v, %v", page, err)
	}
	if _, _, err := reopened.ReadUploadWindow(ctx, "whatsapp", "owner-b", first.ID); !errors.Is(err, ErrUploadWindowMissing) {
		t.Fatalf("foreign read error = %v, want ErrUploadWindowMissing", err)
	}
	foreignPage, err := reopened.ListUploadWindows(ctx, "whatsapp", "owner-b", 0, 10)
	if err != nil {
		t.Fatalf("foreign list returned an error: %v", err)
	} else if len(foreignPage) != 0 {
		t.Fatalf("foreign account observed another account's windows: %+v", foreignPage)
	}
	for _, limit := range []int{0, -1, 101} {
		if _, err := reopened.ListUploadWindows(ctx, "whatsapp", "owner-a", 0, limit); err == nil {
			t.Fatalf("ListUploadWindows accepted limit %d", limit)
		}
	}
}

func TestUploadWindowAllowsInterleavedAccountGapsAndKeepsEpochBoundary(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-epochs.db"))
	before := removalTestMessage("before-marker", "owner-a", "chat-a", "", "body")
	beforeEventID, err := store.SaveInbound(ctx, before)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveInbound(ctx, removalTestMessage("foreign-gap", "owner-b", "chat-b", "", "body")); err != nil {
		t.Fatal(err)
	}
	epoch := strings.Repeat("a", 48)
	if _, err := db.ExecContext(ctx, `INSERT INTO local_account_lineage
		(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES ('whatsapp','owner-a','telephone-computer-whatsapp',?,?,?, ?, '2026-10-02T00:00:00Z')`,
		OwnerID, store.connectionID, "attempt-a", epoch); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveInbound(ctx, removalTestMessage("after-marker-a", "owner-a", "chat-a", "", "body")); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveInbound(ctx, removalTestMessage("foreign-gap-b", "owner-b", "chat-b", "", "body")); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveInbound(ctx, removalTestMessage("after-marker-b", "owner-a", "chat-a", "", "body")); err != nil {
		t.Fatal(err)
	}
	legacy, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0)
	if err != nil || legacy == nil || legacy.ThroughSequence != 1 || legacy.LinkEpoch != nil {
		t.Fatalf("legacy epoch window = %+v, %v", legacy, err)
	}
	_, members, err := store.ReadUploadWindow(ctx, "whatsapp", "owner-a", legacy.ID)
	if err != nil || len(members) != 1 || members[0].Sequence != 1 || members[0].LinkEpoch != nil {
		t.Fatalf("legacy epoch members = %+v, %v", members, err)
	}
	var oldEpoch sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT link_epoch FROM local_event WHERE event_id=?`, beforeEventID).Scan(&oldEpoch); err != nil || oldEpoch.Valid {
		t.Fatalf("opening promoted the legacy event epoch: %+v, %v", oldEpoch, err)
	}
	current, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", legacy.ThroughSequence)
	if err != nil || current == nil || current.AfterSequence != 1 || current.ThroughSequence != 5 || current.MemberCount != 2 || current.LinkEpoch == nil || *current.LinkEpoch != epoch {
		t.Fatalf("known epoch window with interleaved global gaps = %+v, %v", current, err)
	}
	_, members, err = store.ReadUploadWindow(ctx, "whatsapp", "owner-a", current.ID)
	if err != nil || len(members) != 2 || members[0].Sequence != 3 || members[1].Sequence != 5 {
		t.Fatalf("account-scoped members across gaps = %+v, %v", members, err)
	}
}

func TestFailedOrCancelledUploadWindowOpenLeavesNoPartialRow(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-cancel.db"))
	if _, err := store.SaveInbound(ctx, removalTestMessage("message-a", "owner-a", "chat-a", "", "body")); err != nil {
		t.Fatal(err)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := store.OpenUploadWindow(cancelled, "whatsapp", "owner-a", 0); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled open error = %v, want context.Canceled", err)
	}
	if _, err := store.OpenUploadWindow(ctx, "unsupported", "owner-a", 0); err == nil {
		t.Fatal("invalid-network open unexpectedly succeeded")
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_upload_window`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("failed opens left %d partial windows, %v", count, err)
	}
}
