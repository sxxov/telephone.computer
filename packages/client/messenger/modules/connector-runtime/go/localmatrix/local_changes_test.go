package localmatrix

import (
	"context"
	"path/filepath"
	"testing"
)

func TestStoreChangeNotifierRunsAfterCommitAndNotAfterRollback(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "local-changes.db"))
	message := removalTestMessage("notifier-message", "owner-a", "chat-a", "", "local body")
	var notifications int
	var sequences []int64
	store.SetChangeNotifier(func(change LocalChange) {
		notifications++
		if change.ChatKey != ChatKey("whatsapp", "owner-a", "chat-a") || change.Sequence <= 0 {
			t.Errorf("change %d named chat %q at sequence %d", notifications, change.ChatKey, change.Sequence)
		}
		sequences = append(sequences, change.Sequence)
		var eventCount, indexCount, removalCount int
		var text string
		if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_event
			WHERE network='whatsapp' AND account_id='owner-a' AND message_id='notifier-message'`).Scan(&eventCount); err != nil {
			t.Errorf("read committed event during callback: %v", err)
		}
		if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_context_time_index
			WHERE network='whatsapp' AND account_id='owner-a' AND portal_id='chat-a'`).Scan(&indexCount); err != nil {
			t.Errorf("read committed context index during callback: %v", err)
		}
		if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM local_message_removal`).Scan(&removalCount); err != nil {
			t.Errorf("read committed removal during callback: %v", err)
		}
		if eventCount == 1 {
			if err := db.QueryRowContext(ctx, `SELECT text FROM local_event WHERE message_id='notifier-message'`).Scan(&text); err != nil {
				t.Errorf("read committed message during callback: %v", err)
			}
		}
		switch notifications {
		case 1:
			if eventCount != 1 || indexCount != 1 || removalCount != 0 || text != message.Text {
				t.Errorf("inbound callback did not observe its full commit: events=%d index=%d removals=%d text=%q", eventCount, indexCount, removalCount, text)
			}
		case 2:
			if eventCount != 1 || indexCount != 0 || removalCount != 1 || text != "" {
				t.Errorf("removal callback did not observe its full commit: events=%d index=%d removals=%d text=%q", eventCount, indexCount, removalCount, text)
			}
		default:
			t.Errorf("unexpected notifier callback %d", notifications)
		}
	})

	eventID, err := store.SaveInbound(ctx, message)
	if err != nil || eventID == "" {
		t.Fatalf("save inbound: %q, %v", eventID, err)
	}
	if notifications != 1 {
		t.Fatalf("committed inbound notification count=%d, want 1", notifications)
	}

	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_local_change_index
		BEFORE INSERT ON local_context_time_index WHEN NEW.sequence > 1
		BEGIN SELECT RAISE(ABORT, 'injected context index failure'); END`); err != nil {
		t.Fatal(err)
	}
	rolledBack := removalTestMessage("rolled-back-notifier-message", "owner-a", "chat-a", "", "not committed")
	if _, err := store.SaveInbound(ctx, rolledBack); err == nil {
		t.Fatal("injected inbound transaction failure was ignored")
	}
	if notifications != 1 {
		t.Fatalf("rolled-back inbound emitted a notification: got %d, want 1", notifications)
	}
	if _, err := db.ExecContext(ctx, `DROP TRIGGER fail_local_change_index`); err != nil {
		t.Fatal(err)
	}

	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_local_change_scrub
		BEFORE UPDATE OF text,media_handle ON local_event
		WHEN OLD.message_id='notifier-message' AND NEW.text='' AND NEW.media_handle=''
		BEGIN SELECT RAISE(ABORT, 'injected removal scrub failure'); END`); err != nil {
		t.Fatal(err)
	}
	removal := removalFor(message, eventID)
	if _, err := store.SaveRemoval(ctx, removal); err == nil {
		t.Fatal("injected removal transaction failure was ignored")
	}
	if notifications != 1 {
		t.Fatalf("rolled-back removal emitted a notification: got %d, want 1", notifications)
	}
	if _, err := db.ExecContext(ctx, `DROP TRIGGER fail_local_change_scrub`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveRemoval(ctx, removal); err != nil {
		t.Fatal(err)
	}
	if notifications != 2 {
		t.Fatalf("committed removal notification count=%d, want 2", notifications)
	}
	if len(sequences) != 2 || sequences[1] <= sequences[0] {
		t.Fatalf("removal change did not carry its own later sequence: %v", sequences)
	}
}
