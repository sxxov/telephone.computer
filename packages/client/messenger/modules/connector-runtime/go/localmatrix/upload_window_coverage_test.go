package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func TestDisplayReaderSuppressesRetainedRemovedObservationIdentity(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-window-coverage.db"))
	original := removalTestMessage("window-message", "owner-a", "chat-a", "", "private text")
	originalID, err := store.SaveInbound(ctx, original)
	if err != nil {
		t.Fatal(err)
	}
	removalID, err := store.SaveRemoval(ctx, removalFor(original, originalID))
	if err != nil {
		t.Fatal(err)
	}

	var originalSequence int64
	var originalEventID, network, accountID, portalID, receiverID string
	var messageID, partID, revisionID, text, mediaHandle string
	err = db.QueryRowContext(ctx, `SELECT sequence,event_id,network,account_id,portal_id,receiver_id,
		message_id,part_id,revision_id,text,media_handle FROM local_event WHERE event_id=?`, originalID).
		Scan(&originalSequence, &originalEventID, &network, &accountID, &portalID, &receiverID,
			&messageID, &partID, &revisionID, &text, &mediaHandle)
	if err != nil {
		t.Fatal(err)
	}
	if originalSequence != 1 || originalEventID != originalID || network != original.Network ||
		accountID != original.AccountID || portalID != original.PortalID || receiverID != original.ReceiverID ||
		messageID != original.MessageID || partID != original.PartID || revisionID != original.RevisionID ||
		text != "" || mediaHandle != "" {
		t.Fatalf("scrub changed source identity or retained body: seq=%d event=%q network=%q account=%q portal=%q receiver=%q message=%q part=%q revision=%q text=%q media=%q",
			originalSequence, originalEventID, network, accountID, portalID, receiverID, messageID, partID,
			revisionID, text, mediaHandle)
	}

	var removalSequence int64
	var savedRemovalID, removalNetwork, removalAccount, removalPortal, removalReceiver, removalMessage string
	err = db.QueryRowContext(ctx, `SELECT sequence,event_id,network,account_id,portal_id,receiver_id,message_id
		FROM local_message_removal WHERE event_id=?`, removalID).
		Scan(&removalSequence, &savedRemovalID, &removalNetwork, &removalAccount, &removalPortal,
			&removalReceiver, &removalMessage)
	if err != nil {
		t.Fatal(err)
	}
	if removalSequence != 2 || savedRemovalID != removalID || removalNetwork != original.Network ||
		removalAccount != original.AccountID || removalPortal != original.PortalID ||
		removalReceiver != original.ReceiverID || removalMessage != original.MessageID {
		t.Fatalf("removal observation identity changed: seq=%d event=%q network=%q account=%q portal=%q receiver=%q message=%q",
			removalSequence, savedRemovalID, removalNetwork, removalAccount, removalPortal,
			removalReceiver, removalMessage)
	}

	displayed, err := store.ReadEvents(ctx, original.Network, original.AccountID, 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(displayed) != 1 || !displayed[0].Removed || displayed[0].EventID != removalID ||
		displayed[0].EventID == originalID || displayed[0].MessageID != original.MessageID {
		t.Fatalf("display reader should suppress the original and expose the removal: %+v", displayed)
	}
}

func TestUploadWindowOpenedAfterRemovalRetainsOriginalAndRemovalMembers(t *testing.T) {
	ctx := context.Background()
	_, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "removed-before-window.db"))
	original := removalTestMessage("removed-before-window", "owner-a", "chat-a", "caption", "private text")
	originalID, err := store.SaveInbound(ctx, original)
	if err != nil {
		t.Fatal(err)
	}
	removalID, err := store.SaveRemoval(ctx, removalFor(original, originalID))
	if err != nil {
		t.Fatal(err)
	}

	window, err := store.OpenUploadWindow(ctx, original.Network, original.AccountID, 0)
	if err != nil || window == nil {
		t.Fatalf("open window after removal: window=%+v err=%v", window, err)
	}
	if window.AfterSequence != 0 || window.ThroughSequence != 2 || window.MemberCount != 2 {
		t.Fatalf("window omitted a retained original or its successor: %+v", window)
	}
	_, members, err := store.ReadUploadWindow(ctx, original.Network, original.AccountID, window.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(members) != 2 || members[0].Sequence != 1 || members[0].Kind != "event" ||
		members[0].EventID != originalID || members[0].PartID == nil || *members[0].PartID != original.PartID ||
		members[0].RevisionID == nil || *members[0].RevisionID != original.RevisionID ||
		members[1].Sequence != 2 || members[1].Kind != "removal" || members[1].EventID != removalID ||
		members[1].PartID != nil || members[1].RevisionID != nil {
		t.Fatalf("window members do not preserve event/removal identity: %+v", members)
	}
	displayed, err := store.ReadEvents(ctx, original.Network, original.AccountID, 0, 10)
	if err != nil || len(displayed) != 1 || !displayed[0].Removed || displayed[0].EventID != removalID {
		t.Fatalf("display suppression changed while closing an unfiltered window: %+v err=%v", displayed, err)
	}
}

func TestUploadWindowRemainsStableAcrossTimeEnrichmentAndRemoval(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "window-stays-stable.db"))
	original := removalTestMessage("window-stable", "owner-a", "chat-a", "", "private text")
	originalID, err := store.SaveInbound(ctx, original)
	if err != nil {
		t.Fatal(err)
	}
	first, err := store.OpenUploadWindow(ctx, original.Network, original.AccountID, 0)
	if err != nil || first == nil || first.MemberCount != 1 || first.ThroughSequence != 1 {
		t.Fatalf("open original window: window=%+v err=%v", first, err)
	}

	enriched := original
	originalAt := original.SourceTime
	enriched.OriginalMessageAt = &originalAt
	if replay, err := store.SaveInbound(ctx, enriched); err != nil || replay != originalID {
		t.Fatalf("enrich original time through exact replay: event=%q err=%v", replay, err)
	}
	removalID, err := store.SaveRemoval(ctx, removalFor(original, originalID))
	if err != nil {
		t.Fatal(err)
	}

	verified, members, err := store.ReadUploadWindow(ctx, original.Network, original.AccountID, first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if verified.IdentityDigest != first.IdentityDigest || verified.MemberCount != first.MemberCount ||
		len(members) != 1 || members[0].Sequence != 1 || members[0].EventID != originalID {
		t.Fatalf("mutable time/removal successor changed closed membership: first=%+v verified=%+v members=%+v",
			first, verified, members)
	}
	var body, media string
	var storedOriginal sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT text,media_handle,original_message_at FROM local_event WHERE event_id=?`, originalID).
		Scan(&body, &media, &storedOriginal); err != nil {
		t.Fatal(err)
	}
	if body != "" || media != "" || !storedOriginal.Valid ||
		storedOriginal.String != originalAt.UTC().Format(time.RFC3339Nano) {
		t.Fatalf("verification restored scrubbed content or lost enrichment: text=%q media=%q original=%+v",
			body, media, storedOriginal)
	}

	successor, err := store.OpenUploadWindow(ctx, original.Network, original.AccountID, first.ThroughSequence)
	if err != nil || successor == nil || successor.AfterSequence != first.ThroughSequence ||
		successor.ThroughSequence != first.ThroughSequence+1 || successor.MemberCount != 1 {
		t.Fatalf("open successor window: window=%+v err=%v", successor, err)
	}
	_, successorMembers, err := store.ReadUploadWindow(ctx, original.Network, original.AccountID, successor.ID)
	if err != nil || len(successorMembers) != 1 || successorMembers[0].Kind != "removal" ||
		successorMembers[0].EventID != removalID || successorMembers[0].Sequence <= first.ThroughSequence {
		t.Fatalf("removal successor was not outside the original interval: %+v err=%v", successorMembers, err)
	}
}

func TestUploadWindowDetectsIdentityDeletionAndRewrite(t *testing.T) {
	for _, scenario := range []string{"deletion", "rewrite"} {
		t.Run(scenario, func(t *testing.T) {
			ctx := context.Background()
			db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "window-tamper.db"))
			message := removalTestMessage("tampered-"+scenario, "owner-a", "chat-a", "", "private text")
			eventID, err := store.SaveInbound(ctx, message)
			if err != nil {
				t.Fatal(err)
			}
			window, err := store.OpenUploadWindow(ctx, message.Network, message.AccountID, 0)
			if err != nil || window == nil {
				t.Fatalf("open window: window=%+v err=%v", window, err)
			}
			if scenario == "deletion" {
				_, err = db.ExecContext(ctx, `DELETE FROM local_event WHERE event_id=?`, eventID)
			} else {
				_, err = db.ExecContext(ctx, `UPDATE local_event SET message_id=? WHERE event_id=?`,
					message.MessageID+"-rewritten", eventID)
			}
			if err != nil {
				t.Fatal(err)
			}
			assertUploadWindowCoverageFailure(t, store, message.Network, message.AccountID, window)
		})
	}
}

func TestUploadWindowDetectsIdentityInsertedIntoClosedGap(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "window-gap-insert.db"))
	first := removalTestMessage("gap-first", "owner-a", "chat-a", "", "first")
	firstID, err := store.SaveInbound(ctx, first)
	if err != nil {
		t.Fatal(err)
	}
	deleted := removalTestMessage("gap-deleted", "owner-a", "chat-a", "", "deleted")
	deletedID, err := store.SaveInbound(ctx, deleted)
	if err != nil {
		t.Fatal(err)
	}
	third := removalTestMessage("gap-third", "owner-a", "chat-a", "", "third")
	thirdID, err := store.SaveInbound(ctx, third)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM local_event WHERE event_id=?`, deletedID); err != nil {
		t.Fatal(err)
	}
	window, err := store.OpenUploadWindow(ctx, first.Network, first.AccountID, 0)
	if err != nil || window == nil || window.ThroughSequence != 3 || window.MemberCount != 2 {
		t.Fatalf("open interval over sequence gap: window=%+v err=%v", window, err)
	}
	_, err = db.ExecContext(ctx, `INSERT INTO local_event
		(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,
		sender_id,source_time,observed_at,text,reply_to_id,reply_to_part_id,media_handle,original_message_at,link_epoch)
		VALUES (2,'$late-gap:telephone.computer.local',?,?,?,?,?,'','0','peer-a',?,NULL,'late','','', '',NULL,NULL)`,
		first.Network, first.AccountID, first.PortalID, first.ReceiverID, "late-gap", first.SourceTime.UTC().Format(time.RFC3339Nano))
	if err != nil {
		t.Fatal(err)
	}
	assertUploadWindowCoverageFailure(t, store, first.Network, first.AccountID, window)

	var retained int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_event WHERE event_id IN (?,?)`, firstID, thirdID).
		Scan(&retained); err != nil || retained != 2 {
		t.Fatalf("test tampering unexpectedly changed retained window members: count=%d err=%v", retained, err)
	}
}

func TestUploadWindowRejectsCrossTableSequenceCollisionBeforeFirstClose(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "window-new-sequence-collision.db"))
	message := removalTestMessage("new-sequence-collision", "owner-a", "chat-a", "", "first")
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	insertRemovalIdentity(t, db, 1, "$other-removal:telephone.computer.local", message)

	if _, err := store.OpenUploadWindow(ctx, message.Network, message.AccountID, 0); !errors.Is(err, ErrUploadWindowCoverage) {
		t.Fatalf("first OpenUploadWindow error=%v, want ErrUploadWindowCoverage", err)
	}
	var windows int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_upload_window`).Scan(&windows); err != nil || windows != 0 {
		t.Fatalf("failed first close persisted a partial window: count=%d err=%v (event %q)", windows, err, eventID)
	}
}

func TestUploadWindowRejectsCrossTableSequenceCollisionOnReadAndReplay(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "window-existing-sequence-collision.db"))
	first := removalTestMessage("sequence-first", "owner-a", "chat-a", "", "first")
	if _, err := store.SaveInbound(ctx, first); err != nil {
		t.Fatal(err)
	}
	second := removalTestMessage("sequence-second", "owner-a", "chat-a", "", "second")
	if _, err := store.SaveInbound(ctx, second); err != nil {
		t.Fatal(err)
	}
	window, err := store.OpenUploadWindow(ctx, first.Network, first.AccountID, 0)
	if err != nil || window == nil || window.ThroughSequence != 2 || window.MemberCount != 2 {
		t.Fatalf("open initial window: window=%+v err=%v", window, err)
	}
	insertRemovalIdentity(t, db, 2, "$other-removal:telephone.computer.local", second)
	assertUploadWindowCoverageFailure(t, store, first.Network, first.AccountID, window)
}

func TestUploadWindowAllowsSharedEventIDAcrossDistinctKinds(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "window-cross-kind-id.db"))
	message := removalTestMessage("cross-kind-id", "owner-a", "chat-a", "", "first")
	eventID, err := store.SaveInbound(ctx, message)
	if err != nil {
		t.Fatal(err)
	}
	insertRemovalIdentity(t, db, 2, eventID, message)
	window, err := store.OpenUploadWindow(ctx, message.Network, message.AccountID, 0)
	if err != nil || window == nil || window.MemberCount != 2 || window.ThroughSequence != 2 {
		t.Fatalf("distinct kinds sharing event ID were rejected: window=%+v err=%v", window, err)
	}
	_, members, err := store.ReadUploadWindow(ctx, message.Network, message.AccountID, window.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(members) != 2 || members[0].EventID != eventID || members[1].EventID != eventID ||
		members[0].Kind == members[1].Kind {
		t.Fatalf("distinct kind/event identities were not retained: %+v", members)
	}
}

func insertRemovalIdentity(t *testing.T, db *sql.DB, sequence int64, eventID string, message InboundMessage) {
	t.Helper()
	_, err := db.ExecContext(context.Background(), `INSERT INTO local_message_removal
		(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,observed_at,link_epoch)
		VALUES (?,?,?,?,?,?,?,?,NULL)`, sequence, eventID, message.Network, message.AccountID,
		message.PortalID, message.ReceiverID, message.MessageID, "2026-10-02T00:00:00Z")
	if err != nil {
		t.Fatal(err)
	}
}

func assertUploadWindowCoverageFailure(
	t *testing.T,
	store *Store,
	network, accountID string,
	window *UploadWindow,
) {
	t.Helper()
	if _, _, err := store.ReadUploadWindow(context.Background(), network, accountID, window.ID); !errors.Is(err, ErrUploadWindowCoverage) {
		t.Fatalf("ReadUploadWindow error=%v, want ErrUploadWindowCoverage", err)
	}
	if _, err := store.OpenUploadWindow(context.Background(), network, accountID, window.AfterSequence); !errors.Is(err, ErrUploadWindowCoverage) {
		t.Fatalf("OpenUploadWindow replay error=%v, want ErrUploadWindowCoverage", err)
	}
}
