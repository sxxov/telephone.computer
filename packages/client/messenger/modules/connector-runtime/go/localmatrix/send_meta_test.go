package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"
)

// Messenger and Instagram sends bind to their echo by the message id the
// source answered with (M15). The store tests use a bare store, with no
// bridge: they cover the durable steps, in both orders of answer and echo.

func metaCommand(network, commandID string) SendCommand {
	return SendCommand{Network: network, AccountID: "100000000001", CommandID: commandID, PortalID: "200000000001", Text: "hello"}
}

func metaEcho(network, messageID, partID string) InboundMessage {
	return InboundMessage{
		Network: network, AccountID: "100000000001", PortalID: "200000000001", ReceiverID: "100000000001",
		MessageID: messageID, PartID: partID, RevisionID: "0", SenderID: "100000000001",
		SourceTime: time.Now().UTC(), Text: "hello",
	}
}

// metaSend claims a command and marks its dispatch, as a send does before it
// calls the source.
func metaSend(t *testing.T, store *Store, command SendCommand, otid string) SendOutboxRecord {
	t.Helper()
	ctx := context.Background()
	saved, fresh, err := store.ClaimMetaSend(ctx, command, otid, "$net-"+otid)
	if err != nil || !fresh {
		t.Fatalf("claim %s: fresh=%v err=%v", command.CommandID, fresh, err)
	}
	if _, err := store.BeginSendDispatch(ctx, command.AccountID, command.CommandID, otid); err != nil {
		t.Fatal(err)
	}
	return saved
}

func echoOf(t *testing.T, db *sql.DB, commandID string) (status string, messageID, echo sql.NullString) {
	t.Helper()
	err := db.QueryRow(`SELECT status,source_message_id,echo_event_id FROM local_send_outbox WHERE command_id=?`, commandID).Scan(&status, &messageID, &echo)
	if err != nil {
		t.Fatal(err)
	}
	return status, messageID, echo
}

func TestMetaSendBindsTheEchoWhicheverArrivesFirst(t *testing.T) {
	for _, network := range []string{"instagram", "facebook_messenger"} {
		t.Run(network, func(t *testing.T) {
			ctx := context.Background()
			db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
			defer db.Close()

			// The answer first: the echo binds when it is saved.
			first := metaSend(t, store, metaCommand(network, "answer-first"), "1001")
			if _, err := store.ConfirmMetaSend(ctx, first, "mid.$one"); err != nil {
				t.Fatal(err)
			}
			if status, messageID, echo := echoOf(t, db, "answer-first"); status != "source_confirmed" || messageID.String != "mid.$one" || echo.Valid {
				t.Fatalf("after the answer: %s %v %v", status, messageID, echo)
			}
			echoID, err := store.SaveInbound(ctx, metaEcho(network, "mid.$one", "blob_attachment_0"))
			if err != nil {
				t.Fatal(err)
			}
			if _, _, echo := echoOf(t, db, "answer-first"); echo.String != echoID {
				t.Fatalf("the echo was not bound: %v want %s", echo, echoID)
			}

			// The echo first: the answer binds the part that was saved.
			second := metaSend(t, store, metaCommand(network, "echo-first"), "1002")
			echoID, err = store.SaveInbound(ctx, metaEcho(network, "mid.$two", ""))
			if err != nil {
				t.Fatal(err)
			}
			if _, _, echo := echoOf(t, db, "echo-first"); echo.Valid {
				t.Fatal("an echo bound to a command that holds no message id")
			}
			if _, err := store.ConfirmMetaSend(ctx, second, "mid.$two"); err != nil {
				t.Fatal(err)
			}
			if status, _, echo := echoOf(t, db, "echo-first"); status != "source_confirmed" || echo.String != echoID {
				t.Fatalf("after the answer: %s %v want %s", status, echo, echoID)
			}
		})
	}
}

func TestMetaSendBindsOnlyTheFirstPartOfItsOwnMessage(t *testing.T) {
	ctx := context.Background()
	db, store := openOutboxTestStore(t, filepath.Join(t.TempDir(), "connector.db"))
	defer db.Close()
	saved := metaSend(t, store, metaCommand("instagram", "two-parts"), "2001")
	if _, err := store.ConfirmMetaSend(ctx, saved, "mid.$parts"); err != nil {
		t.Fatal(err)
	}
	firstPart, err := store.SaveInbound(ctx, metaEcho("instagram", "mid.$parts", "blob_attachment_0"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveInbound(ctx, metaEcho("instagram", "mid.$parts", "1")); err != nil {
		t.Fatal(err)
	}
	// An edit of the message and another person's message bind nothing.
	edit := metaEcho("instagram", "mid.$parts", "blob_attachment_0")
	edit.RevisionID = "messenger_ls_edit:1"
	edit.SourceEvidence = &SourceEditEvidence{Family: "messenger_ls_edit", Token: "1"}
	if _, err := store.SaveInbound(ctx, edit); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveInbound(ctx, metaEcho("instagram", "mid.$other", "")); err != nil {
		t.Fatal(err)
	}
	if _, _, echo := echoOf(t, db, "two-parts"); echo.String != firstPart {
		t.Fatalf("bound %v, want the first part %s", echo, firstPart)
	}
}

func TestMetaSendStaysAClaimUntilTheSourceAnswers(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "connector.db")
	db, store := openOutboxTestStore(t, path)
	command := metaCommand("facebook_messenger", "replayed")
	saved := metaSend(t, store, command, "3001")

	// The same command claims nothing new.
	again, fresh, err := store.ClaimMetaSend(ctx, command, "3999", "$net-3999")
	if err != nil || fresh || again.SourceTransactionID != "3001" {
		t.Fatalf("replay: %+v fresh=%v err=%v", again, fresh, err)
	}
	// An id already held by another command is refused, so two commands can never bind one message.
	if _, err := store.ConfirmMetaSend(ctx, saved, "mid.$held"); err != nil {
		t.Fatal(err)
	}
	other := metaSend(t, store, metaCommand("facebook_messenger", "other"), "3002")
	if _, err := store.ConfirmMetaSend(ctx, other, "mid.$held"); err == nil {
		t.Fatal("two commands confirmed one message id")
	}
	// A send the source never saw ends as a failure; one nobody knows ends unknown.
	failed := metaSend(t, store, metaCommand("facebook_messenger", "failed"), "3003")
	if record, err := store.SetMetaSendStatus(ctx, failed, SendRetryableFailure); err != nil || record.Status != SendRetryableFailure {
		t.Fatalf("failure: %+v %v", record, err)
	}
	unknown := metaSend(t, store, metaCommand("facebook_messenger", "unknown"), "3004")
	if record, err := store.SetMetaSendStatus(ctx, unknown, SendOutcomeUnknown); err != nil || record.Status != SendOutcomeUnknown {
		t.Fatalf("unknown: %+v %v", record, err)
	}
	if _, err := store.SetMetaSendStatus(ctx, unknown, SendSourceConfirmed); err == nil {
		t.Fatal("a confirmation went through the status call")
	}
	// A later answer settles an unknown outcome.
	if _, err := store.ConfirmMetaSend(ctx, unknown, "mid.$late"); err != nil {
		t.Fatal(err)
	}

	// A claim that never began dispatch is recovered at the next start.
	pending := metaCommand("facebook_messenger", "pending")
	if _, _, err := store.ClaimMetaSend(ctx, pending, "3005", "$net-3005"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, store = openOutboxTestStore(t, path)
	defer db.Close()
	if err := store.ReconcileInterruptedLinkedSends(ctx); err != nil {
		t.Fatal(err)
	}
	if status, _, _ := echoOf(t, db, "pending"); status != "retryable_failure" {
		t.Fatalf("an unstarted claim after a restart is %s", status)
	}
	if status, _, _ := echoOf(t, db, "unknown"); status != "source_confirmed" {
		t.Fatalf("a settled send changed to %s", status)
	}
}
