package localmatrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"path/filepath"
	"strings"
	"testing"
)

func TestUploadWindowRejectsInvalidBoundedIdentityBeforeClosure(t *testing.T) {
	tests := []struct {
		name  string
		field string
		value any
	}{
		{"oversized unicode event id", "event_id", strings.Repeat("界", 86)},
		{"NUL event id", "event_id", "event\x00id"},
		{"invalid UTF-8 event id", "event_id", []byte{0xff}},
		{"oversized portal id", "portal_id", strings.Repeat("界", 86)},
		{"invalid UTF-8 message id", "message_id", []byte{0xc3, 0x28}},
		{"NUL revision id", "revision_id", "revision\x00id"},
		{"oversized part id", "part_id", strings.Repeat("é", 129)},
		{"oversized epoch", "link_epoch", strings.Repeat("a", 49)},
		{"foreign receiver", "receiver_id", "owner-b"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			ctx := context.Background()
			db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-invalid-identity.db"))
			eventID, err := store.SaveInbound(ctx, removalTestMessage("source", "owner-a", "chat-a", "part-a", "body"))
			if err != nil {
				t.Fatal(err)
			}
			query := "UPDATE local_event SET " + test.field + "=? WHERE event_id=?"
			if _, err := db.ExecContext(ctx, query, test.value, eventID); err != nil {
				t.Fatalf("corrupt %s fixture: %v", test.field, err)
			}
			if _, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0); !errors.Is(err, ErrUploadWindowCoverage) {
				t.Fatalf("OpenUploadWindow error = %v, want ErrUploadWindowCoverage", err)
			}
			var count int
			if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_upload_window`).Scan(&count); err != nil || count != 0 {
				t.Fatalf("invalid identity left %d closed windows, %v", count, err)
			}
		})
	}
}

func TestUploadWindowValidatesBadLookaheadAfterEpochBoundary(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-invalid-lookahead.db"))
	if _, err := store.SaveInbound(ctx, removalTestMessage("legacy", "owner-a", "chat-a", "", "body")); err != nil {
		t.Fatal(err)
	}
	epoch := strings.Repeat("a", 48)
	if _, err := db.ExecContext(ctx, `INSERT INTO local_account_lineage
		(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES ('whatsapp','owner-a','bridge-a',?,?,?,?,'2026-10-02T00:00:00Z')`,
		OwnerID, store.connectionID, "attempt-a", epoch); err != nil {
		t.Fatal(err)
	}
	badID := strings.Repeat("界", 86)
	if _, err := store.SaveInbound(ctx, removalTestMessage("known-id", "owner-a", "chat-a", "", "body")); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_event SET message_id=?,link_epoch=? WHERE message_id='known-id'`, badID, epoch); err != nil {
		t.Fatal(err)
	}
	// The malformed second row follows a NULL-to-known epoch boundary. Opening
	// still validates the entire bounded lookahead before closing the first prefix.
	if _, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0); !errors.Is(err, ErrUploadWindowCoverage) {
		t.Fatalf("OpenUploadWindow error = %v, want ErrUploadWindowCoverage", err)
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_upload_window`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("invalid lookahead left %d closed windows, %v", count, err)
	}
}

func TestUploadWindowMalformedSummaryIsCoverageFailureOnOpenReadAndList(t *testing.T) {
	mutations := []struct {
		name  string
		field string
		value any
	}{
		{"oversized close time", "closed_at", strings.Repeat("x", 65)},
		{"oversized digest", "identity_digest", strings.Repeat("a", 65)},
		{"oversized epoch", "link_epoch", strings.Repeat("a", 49)},
		{"negative through sequence", "through_sequence", int64(-1)},
		{"zero member count", "member_count", int64(0)},
	}
	for _, mutation := range mutations {
		t.Run(mutation.name, func(t *testing.T) {
			ctx := context.Background()
			db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-invalid-summary.db"))
			if _, err := store.SaveInbound(ctx, removalTestMessage("source", "owner-a", "chat-a", "", "body")); err != nil {
				t.Fatal(err)
			}
			window, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0)
			if err != nil || window == nil {
				t.Fatalf("seed window = %+v, %v", window, err)
			}
			if _, err := db.ExecContext(ctx, `PRAGMA ignore_check_constraints=ON`); err != nil {
				t.Fatal(err)
			}
			if _, err := db.ExecContext(ctx, `UPDATE local_upload_window SET `+mutation.field+`=? WHERE window_id=?`, mutation.value, window.ID); err != nil {
				t.Fatalf("corrupt summary %s fixture: %v", mutation.field, err)
			}
			if _, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0); !errors.Is(err, ErrUploadWindowCoverage) {
				t.Fatalf("OpenUploadWindow error = %v, want ErrUploadWindowCoverage", err)
			}
			if _, _, err := store.ReadUploadWindow(ctx, "whatsapp", "owner-a", window.ID); !errors.Is(err, ErrUploadWindowCoverage) {
				t.Fatalf("ReadUploadWindow error = %v, want ErrUploadWindowCoverage", err)
			}
			if _, err := store.ListUploadWindows(ctx, "whatsapp", "owner-a", 0, 10); !errors.Is(err, ErrUploadWindowCoverage) {
				t.Fatalf("ListUploadWindows error = %v, want ErrUploadWindowCoverage", err)
			}
		})
	}
}

func TestUploadWindowInt64BoundsAndAutoincrementExhaustion(t *testing.T) {
	ctx := context.Background()
	db, store := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-int64.db"))
	if _, err := store.SaveInbound(ctx, removalTestMessage("source", "owner-a", "chat-a", "", "body")); err != nil {
		t.Fatal(err)
	}
	if empty, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", math.MaxInt64); err != nil || empty != nil {
		t.Fatalf("open after MaxInt64 = %+v, %v; want empty", empty, err)
	}
	if page, err := store.ListUploadWindows(ctx, "whatsapp", "owner-a", math.MaxInt64, 1); err != nil || len(page) != 0 {
		t.Fatalf("list after MaxInt64 = %+v, %v; want empty", page, err)
	}
	if _, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", -1); err == nil {
		t.Fatal("negative after-sequence was accepted")
	}

	// Seed sqlite_sequence from a different scope, then force the AUTOINCREMENT
	// allocator to its signed 64-bit ceiling before opening this scope's window.
	if _, err := db.ExecContext(ctx, `INSERT INTO local_upload_window
		(connection_id,network,account_id,link_epoch,after_sequence,through_sequence,member_count,identity_digest,closed_at)
		VALUES (?, 'whatsapp', 'owner-b', NULL, 10, 11, 1, ?, '2026-10-02T00:00:00Z')`,
		store.connectionID, strings.Repeat("a", 64)); err != nil {
		t.Fatalf("seed sequence allocator: %v", err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE sqlite_sequence SET seq=? WHERE name='local_upload_window'`, int64(math.MaxInt64)); err != nil {
		t.Fatalf("exhaust window IDs: %v", err)
	}
	if _, err := store.OpenUploadWindow(ctx, "whatsapp", "owner-a", 0); err == nil {
		t.Fatal("window ID exhaustion unexpectedly succeeded")
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM local_upload_window WHERE account_id='owner-a'`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("exhausted open left %d partial windows, %v", count, err)
	}
}

func TestUploadWindowMembershipQueryUsesScopedIndexesAndBoundedBranches(t *testing.T) {
	ctx := context.Background()
	db, _ := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-query-plan.db"))
	plans := []struct {
		name    string
		through int64
		limit   int
	}{
		{name: "opening", through: math.MaxInt64, limit: MaxPageEvents},
		{name: "closed verification", through: 200, limit: MaxPageEvents + 1},
	}
	for _, test := range plans {
		t.Run(test.name, func(t *testing.T) {
			rows, err := db.QueryContext(ctx, `EXPLAIN QUERY PLAN `+uploadWindowMembersSQL,
				sql.Named("network", "whatsapp"), sql.Named("account", "owner-a"),
				sql.Named("after", int64(0)), sql.Named("through", test.through), sql.Named("limit", test.limit))
			if err != nil {
				t.Fatal(err)
			}
			var plan strings.Builder
			for rows.Next() {
				var id, parent, unused int
				var detail string
				if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
					rows.Close()
					t.Fatal(err)
				}
				plan.WriteString(detail)
				plan.WriteByte('\n')
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			if err := rows.Close(); err != nil {
				t.Fatal(err)
			}
			text := plan.String()
			t.Logf("actual EXPLAIN QUERY PLAN (through=%d, limit=%d):\n%s", test.through, test.limit, text)
			for _, table := range []struct {
				name  string
				index string
			}{
				{name: "local_event", index: "local_event_account_sequence"},
				{name: "local_message_removal", index: "local_message_removal_account_sequence"},
			} {
				if !strings.Contains(text, table.index) {
					t.Fatalf("production membership query plan does not seek %s via %s:\n%s", table.name, table.index, text)
				}
				if !strings.Contains(text, table.name+" USING INDEX "+table.index+" (network=? AND account_id=? AND sequence>? AND sequence<?)") {
					t.Fatalf("production membership query plan lacks scoped equality and both sequence range seeks for %s:\n%s", table.name, text)
				}
			}
		})
	}
}

func TestUploadWindowMembershipQueryBoundsInterleavedAccountsAndClosedRange(t *testing.T) {
	ctx := context.Background()
	db, _ := openRemovalTestStore(t, filepath.Join(t.TempDir(), "upload-interleaved-query.db"))
	for sequence := 1; sequence <= 600; sequence++ {
		account := "owner-a"
		if sequence%2 == 0 {
			account = "owner-b"
		}
		if sequence%4 < 2 {
			_, err := db.ExecContext(ctx, `INSERT INTO local_event
				(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,part_id,revision_id,
				sender_id,source_time,text,reply_to_id,media_handle,link_epoch)
				VALUES (?,?,?,?,?,?,?,?,?,'sender','2026-10-02T00:00:00Z','body','', '', NULL)`,
				sequence, fmt.Sprintf("event-%04d", sequence),
				"whatsapp", account, "portal", account, fmt.Sprintf("message-%04d", sequence), "", "0")
			if err != nil {
				t.Fatalf("insert event %d: %v", sequence, err)
			}
		} else {
			_, err := db.ExecContext(ctx, `INSERT INTO local_message_removal
				(sequence,event_id,network,account_id,portal_id,receiver_id,message_id,observed_at,link_epoch)
				VALUES (?,?,?,?,?,?,?,'2026-10-02T00:00:00Z',NULL)`,
				sequence, fmt.Sprintf("removal-%04d", sequence),
				"whatsapp", account, "portal", account, fmt.Sprintf("message-%04d", sequence))
			if err != nil {
				t.Fatalf("insert removal %d: %v", sequence, err)
			}
		}
	}
	assertQuery := func(through int64, limit, wantCount int) {
		t.Helper()
		rows, err := db.QueryContext(ctx, uploadWindowMembersSQL,
			sql.Named("network", "whatsapp"), sql.Named("account", "owner-a"),
			sql.Named("after", int64(0)), sql.Named("through", through), sql.Named("limit", limit))
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		count := 0
		var previous int64
		for rows.Next() {
			var sequence int64
			var kind, eventID, network, account, portal, receiver, message string
			var epoch, part, revision sql.NullString
			var invalid int
			if err := rows.Scan(&sequence, &kind, &eventID, &network, &account, &portal,
				&receiver, &message, &epoch, &part, &revision, &invalid); err != nil {
				t.Fatal(err)
			}
			if invalid != 0 || sequence <= previous || sequence > through || account != "owner-a" || receiver != "owner-a" {
				t.Fatalf("query returned out-of-scope/unbounded row: seq=%d account=%q receiver=%q invalid=%d", sequence, account, receiver, invalid)
			}
			previous = sequence
			count++
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		if count != wantCount {
			t.Fatalf("query through=%d limit=%d returned %d rows, want %d", through, limit, count, wantCount)
		}
	}
	assertQuery(math.MaxInt64, MaxPageEvents, MaxPageEvents)
	assertQuery(200, MaxPageEvents+1, 100)
}
