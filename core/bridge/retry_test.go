package bridge

import (
	"bytes"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"

	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
)

// A Retry claims again only a send that can go again under the id it first had, with the file it first had: one
// still waiting in the outbox (a second tap), one failed before sends kept their command id, and a photo failed before
// failed sends kept their file are each refused and left as they were. A text failed temporarily with its id is
// claimed again.
func TestARetryClaimsAgainOnlyAFailedSendWithItsIDAndFile(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "core.sqlite")
	s, err := store.Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	raw, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := raw.Close(); err != nil {
			t.Error(err)
		}
	}()
	b, err := start(t.Context(), s, network.Database.Open(t), &world{media: t.TempDir(), features: makePhotoFeatures()})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	rows, err := b.readChatRows(t.Context(), dm)
	if err != nil {
		t.Fatal(err)
	}
	b.matrix.HoldOutbox(b.login.ID)
	sendText := func() int64 {
		rowid, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{Body: sink.Sentinel,
			At: deriveEventTime(9)})
		if err != nil {
			t.Fatal(err)
		}
		return rowid
	}
	waiting := sendText()
	unnamed := sendText()
	failSendRetryable(t, b, rows.chat.ID, unnamed)
	if _, err := raw.ExecContext(t.Context(), "UPDATE message SET command_id = NULL WHERE rowid = ?", unnamed); err != nil {
		t.Fatal(err)
	}
	staged, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
	if err != nil || !fits {
		t.Fatalf("could not stage the photo: %v", err)
	}
	fileless, err := b.matrix.SendViaOutbox(t.Context(), rows.chat.ID, OutboxText{At: deriveEventTime(9),
		File: &OutboxFile{Kind: event.MsgImage, Staged: staged, Name: "photo.jpg", Mime: "image/jpeg"}})
	if err != nil {
		t.Fatal(err)
	}
	failSendRetryable(t, b, rows.chat.ID, fileless)
	if err := b.store.Write(t.Context(), func(q *coredb.Queries) error {
		return q.UnnameSendFile(t.Context(), fileless)
	}); err != nil {
		t.Fatal(err)
	}
	retryable := sendText()
	failSendRetryable(t, b, rows.chat.ID, retryable)

	for name, rowid := range map[string]int64{"a send still waiting": waiting, "a send with no command id": unnamed,
		"a photo whose file is gone": fileless} {
		before := readRowStatus(t, b, rowid)
		if err := b.matrix.RetryViaOutbox(t.Context(), store.MessagePart{Rowid: rowid, Chat: rows.chat.ID}); !errors.Is(err, ErrRetryRefused) {
			t.Errorf("a Retry of %s answered %v; want %v", name, err, ErrRetryRefused)
		}
		if after := readRowStatus(t, b, rowid); after != before {
			t.Errorf("the refused Retry of %s moved it from %s to %s", name, before, after)
		}
	}
	if err := b.matrix.RetryViaOutbox(t.Context(), store.MessagePart{Rowid: retryable, Chat: rows.chat.ID}); err != nil {
		t.Errorf("a Retry of a failed text answered %v; want it claimed", err)
	}
	if got := readRowStatus(t, b, retryable); got != corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK {
		t.Errorf("the retried text is %s; want it waiting behind its held login", got)
	}
}

// failSendRetryable fails the send of row rowid in chat as writeSendOutcome writes the network's temporary refusal:
// the outbox lets it go and its row keeps its file.
func failSendRetryable(t *testing.T, b *bridged, chat, rowid int64) {
	pending, waiting := store.ReadOutboxStatuses()
	if err := b.store.Write(t.Context(), func(q *coredb.Queries) error {
		if err := q.FailPart(t.Context(), coredb.FailPartParams{Status: corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE,
			Rowid: rowid, ChatID: chat, Pending: pending, Waiting: waiting}); err != nil {
			return err
		}
		return q.ReleaseSend(t.Context(), rowid)
	}); err != nil {
		t.Fatal(err)
	}
}

// readRowStatus reads the row by its rowid through the raw parts, as readChatRows clears every rowid.
func readRowStatus(t *testing.T, b *bridged, rowid int64) corev1.MessageStatus {
	var parts []coredb.Message
	rows, err := b.readChatRows(t.Context(), dm)
	if err == nil {
		err = b.store.Read(t.Context(), func(q *coredb.Queries) (err error) {
			parts, err = q.ListChatParts(t.Context(), rows.chat.ID)
			return err
		})
	}
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range parts {
		if part.Rowid == rowid {
			return part.Status
		}
	}
	t.Fatalf("no row %d", rowid)
	return 0
}
