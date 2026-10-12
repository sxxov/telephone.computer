package localmatrix

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/mattn/go-sqlite3"
)

const recoveryEpoch = "0123456789abcdef0123456789abcdef0123456789abcdef"

func TestClaimLinkedSendReplayDoesNotAllocateAndRejectsPayloadOrLineageConflict(t *testing.T) {
	f := newSendStatusFixture(t)
	command := testSendCommand(string(f.portal.Receiver), "recovery-claim")
	first, created, err := f.store.ClaimLinkedSend(f.ctx, command, "source-raw", "$source-event", legacyLinkEpoch)
	if err != nil || !created {
		t.Fatalf("initial linked claim: created=%t record=%+v err=%v", created, first, err)
	}
	var cursor int64
	if err := f.db.QueryRowContext(f.ctx, `SELECT sequence FROM local_send_cursor WHERE singleton=1`).Scan(&cursor); err != nil {
		t.Fatal(err)
	}
	replay, created, err := f.store.ClaimLinkedSend(f.ctx, command, "different-raw", "$different-event", legacyLinkEpoch)
	if err != nil || created || replay.Sequence != first.Sequence || replay.SourceTransactionID != first.SourceTransactionID || replay.EventID != first.EventID {
		t.Fatalf("exact linked replay changed claim: created=%t record=%+v err=%v", created, replay, err)
	}
	changed := command
	changed.Text += " changed"
	if _, _, err := f.store.ClaimLinkedSend(f.ctx, changed, "different-raw", "$different-event", legacyLinkEpoch); err == nil {
		t.Fatal("changed payload reused linked command ID")
	}
	if _, _, err := f.store.ClaimLinkedSend(f.ctx, command, "source-raw", "$source-event", recoveryEpoch); err == nil {
		t.Fatal("claim with a different lineage epoch was accepted")
	}
	var after int64
	if err := f.db.QueryRowContext(f.ctx, `SELECT sequence FROM local_send_cursor WHERE singleton=1`).Scan(&after); err != nil || after != cursor {
		t.Fatalf("replays/conflicts advanced send cursor from %d to %d: %v", cursor, after, err)
	}
}

func TestLinkedSendTransitionsRequireMatchingDispatchMarkerAndIdentity(t *testing.T) {
	f := newSendStatusFixture(t)
	preCommand := testSendCommand(string(f.portal.Receiver), "recovery-status-pre")
	queued, _, err := f.store.ClaimLinkedSend(f.ctx, preCommand, "status-pre-raw", "$status-pre-event", legacyLinkEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.SetLinkedSendStatus(f.ctx, queued, legacyLinkEpoch, SendRetryableFailure, false); err != nil {
		t.Fatalf("pre-marker retryable transition: %v", err)
	}
	if _, err := f.store.SetLinkedSendStatus(f.ctx, queued, legacyLinkEpoch, SendOutcomeUnknown, true); err == nil {
		t.Fatal("pre-marker row accepted post-dispatch unknown outcome")
	}
	if _, err := f.store.SetLinkedSendStatus(f.ctx, queued, legacyLinkEpoch, SendSourceConfirmed, true); err == nil {
		t.Fatal("pre-marker row accepted source confirmation")
	}
	command := testSendCommand(string(f.portal.Receiver), "recovery-status-post")
	startedClaim, _, err := f.store.ClaimLinkedSend(f.ctx, command, "status-raw", "$status-event", legacyLinkEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.BeginSendDispatch(f.ctx, command.AccountID, command.CommandID, startedClaim.SourceTransactionID); err != nil {
		t.Fatal(err)
	}
	started, err := readSendOutbox(f.ctx, f.db, command.AccountID, command.CommandID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.SetLinkedSendStatus(f.ctx, started.SendOutboxRecord, legacyLinkEpoch, SendRetryableFailure, false); err == nil {
		t.Fatal("post-marker row accepted retryable outcome")
	}
	if _, err := f.store.SetLinkedSendStatus(f.ctx, started.SendOutboxRecord, legacyLinkEpoch, SendOutcomeUnknown, true); err != nil {
		t.Fatalf("post-marker unknown outcome: %v", err)
	}
	unknown, err := readSendOutbox(f.ctx, f.db, command.AccountID, command.CommandID)
	if err != nil {
		t.Fatal(err)
	}
	confirmed, err := f.store.SetLinkedSendStatus(f.ctx, unknown.SendOutboxRecord, legacyLinkEpoch, SendSourceConfirmed, true)
	if err != nil || confirmed.Status != SendSourceConfirmed {
		t.Fatalf("source confirmation: record=%+v err=%v", confirmed, err)
	}
	if got, err := f.store.SetLinkedSendStatus(f.ctx, unknown.SendOutboxRecord, legacyLinkEpoch, SendOutcomeUnknown, true); err != nil || got.Status != SendSourceConfirmed {
		t.Fatalf("confirmed status was not preserved: record=%+v err=%v", got, err)
	}
	wrongRaw := started.SendOutboxRecord
	wrongRaw.SourceTransactionID = "other-raw"
	if _, err := f.store.SetLinkedSendStatus(f.ctx, wrongRaw, legacyLinkEpoch, SendOutcomeUnknown, true); err == nil {
		t.Fatal("status update accepted wrong raw transaction")
	}
	wrongEvent := started.SendOutboxRecord
	wrongEvent.EventID = "$other-event"
	if _, err := f.store.SetLinkedSendStatus(f.ctx, wrongEvent, legacyLinkEpoch, SendOutcomeUnknown, true); err == nil {
		t.Fatal("status update accepted wrong event")
	}
	if _, err := f.store.SetLinkedSendStatus(f.ctx, started.SendOutboxRecord, recoveryEpoch, SendOutcomeUnknown, true); err == nil {
		t.Fatal("status update accepted wrong epoch")
	}
}

func TestStartupReconcilesOnlyUnstartedLinkedWhatsAppClaims(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "startup.db")
	db, store := openOutboxTestStore(t, path)
	account := "startup-account"
	_, err := db.ExecContext(ctx, `INSERT INTO local_account_lineage(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES('whatsapp',?,'telephone-computer-whatsapp',?,?, 'startup-attempt',?,'2026-10-01T00:00:00Z')`, account, OwnerID, store.ConnectionID(), recoveryEpoch)
	if err != nil {
		t.Fatal(err)
	}
	linked, _, err := store.ClaimLinkedSend(ctx, testSendCommand(account, "startup-linked"), "linked-raw", "$linked-event", recoveryEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_send_outbox SET network='instagram' WHERE account_id=? AND command_id=?`, account, linked.Command.CommandID); err != nil {
		t.Fatal(err)
	}
	whatsappLinked, _, err := store.ClaimLinkedSend(ctx, testSendCommand(account, "startup-whatsapp"), "whatsapp-raw", "$whatsapp-event", recoveryEpoch)
	if err != nil {
		t.Fatal(err)
	}
	legacy, err := store.ClaimSend(ctx, testSendCommand(account, "startup-legacy"), "legacy-raw", "$legacy-event")
	if err != nil {
		t.Fatal(err)
	}
	started, _, err := store.ClaimLinkedSend(ctx, testSendCommand(account, "startup-started"), "started-raw", "$started-event", recoveryEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.BeginSendDispatch(ctx, started.Command.AccountID, started.Command.CommandID, started.SourceTransactionID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_send_outbox SET status='outcome_unknown' WHERE account_id=? AND command_id=?`, started.Command.AccountID, started.Command.CommandID); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	store, err = NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.ReconcileInterruptedLinkedSends(ctx); err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct {
		id      string
		want    SendStatus
		started bool
	}{
		{linked.Command.CommandID, SendQueued, false},
		{whatsappLinked.Command.CommandID, SendRetryableFailure, false},
		{legacy.Command.CommandID, SendQueued, false},
		{started.Command.CommandID, SendOutcomeUnknown, true},
	} {
		got, readErr := readSendOutbox(ctx, db, account, item.id)
		if readErr != nil || got.Status != item.want || got.DispatchStarted != item.started {
			t.Fatalf("startup row %q: status=%q marker=%t err=%v, want %q/%t", item.id, got.Status, got.DispatchStarted, readErr, item.want, item.started)
		}
	}
}

func TestLinkedSendStatusFailedDeferredForeignKeyCommitLeavesPriorState(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "failed-status-commit.db")
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer db.Close()
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer store.CloseContextTimeIndex()
	account := "failed-commit-account"
	if _, err := db.ExecContext(ctx, `INSERT INTO local_account_lineage(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES('whatsapp',?,'telephone-computer-whatsapp',?,?, 'failed-attempt',?,'2026-10-01T00:00:00Z')`, account, OwnerID, store.ConnectionID(), recoveryEpoch); err != nil {
		t.Fatal(err)
	}
	command := testSendCommand(account, "failed-status-commit")
	queued, _, err := store.ClaimLinkedSend(ctx, command, "failed-raw", "$failed-event", recoveryEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.BeginSendDispatch(ctx, account, command.CommandID, queued.SourceTransactionID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `PRAGMA foreign_keys=ON`); err != nil {
		t.Fatal(err)
	}
	var foreignKeys int
	if err := db.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&foreignKeys); err != nil || foreignKeys != 1 {
		t.Fatalf("deferred-commit fixture foreign keys=%d, %v", foreignKeys, err)
	}
	if _, err := db.ExecContext(ctx, `CREATE TABLE send_commit_parent (id INTEGER PRIMARY KEY);
		CREATE TABLE send_commit_child (parent_id INTEGER REFERENCES send_commit_parent(id) DEFERRABLE INITIALLY DEFERRED);
		CREATE TRIGGER fail_status_at_commit AFTER UPDATE OF status ON local_send_outbox
		WHEN NEW.account_id='failed-commit-account' AND NEW.command_id='failed-status-commit'
		BEGIN INSERT INTO send_commit_child(parent_id) VALUES(999); END;`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.SetLinkedSendStatus(ctx, queued, recoveryEpoch, SendOutcomeUnknown, true); err == nil {
		t.Fatal("status update hid deferred foreign-key failure at COMMIT")
	}
	got, err := readSendOutbox(ctx, db, account, command.CommandID)
	if err != nil || got.Status != SendQueued || !got.DispatchStarted {
		t.Fatalf("failed COMMIT changed durable state: status=%q marker=%t err=%v", got.Status, got.DispatchStarted, err)
	}
}

var sendRecoveryCommitFault struct {
	once     sync.Once
	armed    atomic.Bool
	observed atomic.Bool
}

type sendRecoveryCommitDriver struct{ base sqlite3.SQLiteDriver }

func (d *sendRecoveryCommitDriver) Open(name string) (driver.Conn, error) {
	c, err := d.base.Open(name)
	if err != nil {
		return nil, err
	}
	return &sendRecoveryCommitConn{Conn: c}, nil
}

type sendRecoveryCommitConn struct{ driver.Conn }

func (c *sendRecoveryCommitConn) Begin() (driver.Tx, error) {
	tx, err := c.Conn.Begin()
	if err != nil {
		return nil, err
	}
	return &sendRecoveryCommitTx{Tx: tx}, nil
}

type sendRecoveryCommitTx struct{ driver.Tx }

func (tx *sendRecoveryCommitTx) Commit() error {
	err := tx.Tx.Commit()
	if err == nil && sendRecoveryCommitFault.armed.Swap(false) {
		sendRecoveryCommitFault.observed.Store(true)
		return errors.New("synthetic COMMIT response lost after durability")
	}
	return err
}

func TestLinkedSendStatusRereadsAfterLostCommitResponse(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "lost-commit.db")
	base, baseStore := openOutboxTestStore(t, path)
	if _, err := base.ExecContext(ctx, `INSERT INTO local_account_lineage(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES('whatsapp','lost-account','telephone-computer-whatsapp',?,?, 'lost-attempt',?,'2026-10-01T00:00:00Z')`, OwnerID, baseStore.ConnectionID(), recoveryEpoch); err != nil {
		t.Fatal(err)
	}
	if err := base.Close(); err != nil {
		t.Fatal(err)
	}
	sendRecoveryCommitFault.once.Do(func() { sql.Register("send_recovery_commit_response_loss", &sendRecoveryCommitDriver{}) })
	db, err := sql.Open("send_recovery_commit_response_loss", path+"?_foreign_keys=on&_journal_mode=WAL&_busy_timeout=5000")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer db.Close()
	store, err := NewStore(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer store.CloseContextTimeIndex()
	command := testSendCommand("lost-account", "lost-status-commit")
	queued, _, err := store.ClaimLinkedSend(ctx, command, "lost-raw", "$lost-event", recoveryEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.BeginSendDispatch(ctx, command.AccountID, command.CommandID, queued.SourceTransactionID); err != nil {
		t.Fatal(err)
	}
	sendRecoveryCommitFault.observed.Store(false)
	sendRecoveryCommitFault.armed.Store(true)
	defer sendRecoveryCommitFault.armed.Store(false)
	durable, err := store.SetLinkedSendStatus(ctx, queued, recoveryEpoch, SendSourceConfirmed, true)
	if err != nil || durable.Status != SendSourceConfirmed || !sendRecoveryCommitFault.observed.Load() {
		t.Fatalf("lost COMMIT response reread: status=%q observed=%t err=%v", durable.Status, sendRecoveryCommitFault.observed.Load(), err)
	}
}

func TestMalformedStoredOriginalTimeRejectsSendDisplay(t *testing.T) {
	f := newSendStatusFixture(t)
	command := testSendCommand(string(f.portal.Receiver), "malformed-original")
	command.PortalID = string(f.portal.ID)
	eventID, _ := f.addCanonicalRevision(t, "malformed-raw")
	claimed, _, err := f.store.ClaimLinkedSend(f.ctx, command, "malformed-raw", "$malformed-event", legacyLinkEpoch)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.ExecContext(f.ctx, `UPDATE local_send_outbox SET echo_event_id=? WHERE account_id=? AND command_id=?`, eventID, command.AccountID, command.CommandID); err != nil {
		t.Fatal(err)
	}
	view, err := f.store.ReadSendStatus(f.ctx, f.bridge.DB, "whatsapp", command.AccountID, command.PortalID, claimed.Command.CommandID)
	if err != nil || view == nil || view.Disposition != "canonical" || view.Message == nil {
		t.Fatalf("canonical send display was not established before corruption: view=%+v err=%v", view, err)
	}
	if _, err := f.db.ExecContext(f.ctx, `UPDATE local_event SET original_message_at='not-an-instant' WHERE event_id=?`, view.Message.EventID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.ReadSendStatus(f.ctx, f.bridge.DB, "whatsapp", command.AccountID, command.PortalID, claimed.Command.CommandID); err == nil {
		t.Fatal("send display accepted malformed stored original time")
	}
}
