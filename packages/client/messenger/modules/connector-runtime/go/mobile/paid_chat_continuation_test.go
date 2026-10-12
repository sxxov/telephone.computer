package mobile

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

type savedUploadFixture struct {
	path, accountID, connectionID, generation, linkEpoch, batchID string
	scope                                                         localmatrix.PaidPreparationScope
	transport                                                     localmatrix.PaidUploadTransport
}

func createSavedUploadFixture(t *testing.T) savedUploadFixture {
	t.Helper()
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := Open("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close original WhatsApp runtime: %v", err)
		}
	})
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456821")
	accountID := string(login.ID)
	epoch, err := runtime.store.RecordFirstWhatsAppLineage(context.Background(), "telephone-computer-whatsapp", accountID, "saved-upload-first-pairing")
	if err != nil {
		t.Fatal(err)
	}
	scope := localmatrix.PaidPreparationScope{
		Version: 1, ControlOrigin: "https://control.example", ActorID: "actor-saved-upload",
		InstallationID: "installation-saved-upload", RegistrationID: "registration-saved-upload",
		SourceLinkID: "source-link-saved-upload", OwnerConnectionID: "owner-connection-saved-upload",
		ConnectionID: runtime.connectionID, Network: "whatsapp", AccountID: accountID, LinkEpoch: epoch,
		GroupID: "paid-group-saved-upload", PortalID: "saved-chat", AccessRevision: 3, RuleRevision: 4,
		SelectionMode: "explicit", AssignmentID: "assignment-saved-upload", AssignmentEpoch: 5,
	}
	now := time.Date(2026, 10, 3, 1, 2, 3, 0, time.UTC)
	message := localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: accountID, PortalID: scope.PortalID, ReceiverID: accountID,
		MessageID: "saved-source-message", PartID: "0", RevisionID: "0", SenderID: "source-peer",
		SourceTime: now, OriginalMessageAt: &now, Text: "saved local continuation evidence",
	}
	if _, err := runtime.store.SaveInbound(context.Background(), message); err != nil {
		t.Fatal(err)
	}
	txn, err := runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	prepared, err := runtime.store.PreparePaidChatWindow(context.Background(), txn, scope, 0)
	if err != nil || prepared.Kind != "prepared" || prepared.Window == nil {
		_ = txn.Rollback()
		t.Fatalf("prepare saved upload fixture = %+v, %v", prepared, err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	transport := paidUploadTestTransport()
	txn, err = runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	batch, err := runtime.store.ReadPaidChatUpload(context.Background(), txn, scope, runtime.generation, prepared.Window.Window.ID, 0, transport)
	if err != nil || batch.Kind != "ready" || batch.BatchID == "" {
		_ = txn.Rollback()
		t.Fatalf("create saved upload fixture batch = %+v, %v", batch, err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	return savedUploadFixture{path: path, accountID: accountID, connectionID: runtime.connectionID,
		generation: runtime.generation, linkEpoch: epoch, batchID: batch.BatchID, scope: scope, transport: transport}
}

func paidUploadRowsSnapshot(t *testing.T, db *sql.DB) string {
	t.Helper()
	tables := []struct {
		name  string
		order string
	}{
		{name: "local_paid_prep_scope", order: "scope_id"},
		{name: "local_paid_prep_window", order: "scope_id,window_id"},
		{name: "local_paid_prep_member", order: "scope_id,window_id,sequence"},
		{name: "local_paid_upload_batch", order: "batch_id"},
		{name: "local_paid_upload_member", order: "batch_id,sequence"},
		{name: "local_paid_upload_terminal", order: "batch_id"},
	}
	snapshot := make(map[string][][]any, len(tables))
	for _, table := range tables {
		rows, err := db.Query("SELECT * FROM " + table.name + " ORDER BY " + table.order)
		if err != nil {
			t.Fatalf("read %s snapshot: %v", table.name, err)
		}
		columns, err := rows.Columns()
		if err != nil {
			_ = rows.Close()
			t.Fatalf("read %s columns: %v", table.name, err)
		}
		for rows.Next() {
			values := make([]any, len(columns))
			pointers := make([]any, len(columns))
			for index := range values {
				pointers[index] = &values[index]
			}
			if err := rows.Scan(pointers...); err != nil {
				_ = rows.Close()
				t.Fatalf("scan %s row: %v", table.name, err)
			}
			for index, value := range values {
				if bytes, ok := value.([]byte); ok {
					values[index] = string(bytes)
				}
			}
			snapshot[table.name] = append(snapshot[table.name], values)
		}
		if err := rows.Err(); err != nil {
			_ = rows.Close()
			t.Fatalf("iterate %s rows: %v", table.name, err)
		}
		if err := rows.Close(); err != nil {
			t.Fatalf("close %s rows: %v", table.name, err)
		}
	}
	encoded, err := json.Marshal(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func readSavedUploadFromStore(t *testing.T, runtime *Runtime, fixture savedUploadFixture) localmatrix.SavedPaidUpload {
	t.Helper()
	txn, err := runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := runtime.store.ReadSavedPaidChatUpload(context.Background(), txn, fixture.scope.ControlOrigin,
		fixture.scope.ActorID, fixture.scope.InstallationID, fixture.batchID)
	if err != nil {
		_ = txn.Rollback()
		t.Fatal(err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	return saved
}

func requireSavedBlockedEnvelope(t *testing.T, encoded, connectionID, generation, batchID, reason string) {
	t.Helper()
	decoder := json.NewDecoder(strings.NewReader(encoded))
	decoder.DisallowUnknownFields()
	var envelope struct {
		Version      int    `json:"version"`
		Kind         string `json:"kind"`
		ConnectionID string `json:"connectionId"`
		Generation   string `json:"generation"`
		BatchID      string `json:"batchId"`
		Reason       string `json:"reason"`
	}
	if err := decoder.Decode(&envelope); err != nil {
		t.Fatalf("decode blocked saved upload envelope %q: %v", encoded, err)
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		t.Fatalf("blocked saved upload envelope has a trailing value: %q", encoded)
	}
	if envelope.Version != 1 || envelope.Kind != "saved_blocked" || envelope.ConnectionID != connectionID ||
		envelope.Generation != generation || envelope.BatchID != batchID || envelope.Reason != reason {
		t.Fatalf("blocked saved upload envelope = %+v", envelope)
	}
}

func TestSavedPaidChatUploadAfterRuntimeReopenKeepsOriginalGenerationAndRows(t *testing.T) {
	fixture := createSavedUploadFixture(t)
	runtime, err := Open("whatsapp", fixture.path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close reopened WhatsApp runtime: %v", err)
		}
	})
	if runtime.connectionID != fixture.connectionID || runtime.generation == fixture.generation {
		t.Fatalf("reopen identity connection=%q generation=%q, original connection=%q generation=%q",
			runtime.connectionID, runtime.generation, fixture.connectionID, fixture.generation)
	}
	login := loadOfflineWhatsAppLogin(t, runtime, fixture.accountID)
	if string(login.ID) != fixture.accountID {
		t.Fatal("reopened runtime did not retain the same local account")
	}
	txn, err := runtime.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	epoch, err := runtime.store.ReadWhatsAppPreparationEpoch(context.Background(), txn, fixture.accountID)
	_ = txn.Rollback()
	if err != nil || epoch != fixture.linkEpoch {
		t.Fatalf("reopened source link epoch=%q, want original=%q, error=%v", epoch, fixture.linkEpoch, err)
	}
	before := paidUploadRowsSnapshot(t, runtime.db)

	stored := readSavedUploadFromStore(t, runtime, fixture)
	if stored.Kind != "saved_ready" || stored.Scope != fixture.scope || stored.OriginalGeneration != fixture.generation ||
		stored.Upload.BatchID != fixture.batchID || stored.Upload.BodySHA256 == "" || stored.OriginalTransport.ReservationID != fixture.transport.ReservationID {
		t.Fatalf("reconstructed saved upload identity = %+v", stored)
	}
	var body struct {
		ConnectionID         string `json:"connectionId"`
		ConnectionGeneration string `json:"connectionGeneration"`
	}
	if err := json.Unmarshal([]byte(stored.Upload.BodyJSON), &body); err != nil || body.ConnectionID != fixture.connectionID || body.ConnectionGeneration != fixture.generation {
		t.Fatalf("saved body identity = %+v, error=%v", body, err)
	}

	if bodyJSON, err := runtime.ReadSavedPaidChatUpload(runtime.connectionID, runtime.generation,
		fixture.scope.ControlOrigin, fixture.scope.ActorID, fixture.scope.InstallationID, fixture.batchID); err != nil {
		t.Fatalf("offline source did not return its blocked status: %v", err)
	} else {
		requireSavedBlockedEnvelope(t, bodyJSON, runtime.connectionID, runtime.generation, fixture.batchID, "source_unavailable")
	}
	for _, invalid := range []struct {
		name, actorID, installationID, batchID string
	}{
		{name: "wrong actor", actorID: "wrong-actor", installationID: fixture.scope.InstallationID, batchID: fixture.batchID},
		{name: "wrong installation", actorID: fixture.scope.ActorID, installationID: "wrong-installation", batchID: fixture.batchID},
		{name: "wrong source batch", actorID: fixture.scope.ActorID, installationID: fixture.scope.InstallationID, batchID: strings.Repeat("0", 64)},
	} {
		t.Run(invalid.name, func(t *testing.T) {
			bodyJSON, err := runtime.ReadSavedPaidChatUpload(runtime.connectionID, runtime.generation,
				fixture.scope.ControlOrigin, invalid.actorID, invalid.installationID, invalid.batchID)
			if err == nil || bodyJSON != "" {
				t.Fatalf("invalid saved identity exported body %q, error=%v", bodyJSON, err)
			}
		})
	}
	if bodyJSON, err := runtime.ReadSavedPaidChatUpload(runtime.connectionID, fixture.generation,
		fixture.scope.ControlOrigin, fixture.scope.ActorID, fixture.scope.InstallationID, fixture.batchID); err == nil || bodyJSON != "" {
		t.Fatalf("old Runtime generation exported saved body %q, error=%v", bodyJSON, err)
	}
	if after := paidUploadRowsSnapshot(t, runtime.db); after != before {
		t.Fatal("saved upload read changed the original preparation, batch, member, or terminal rows")
	}
}

func TestSavedPaidChatUploadBlocksWhenSourceEpochNoLongerMatches(t *testing.T) {
	fixture := createSavedUploadFixture(t)
	runtime, err := Open("whatsapp", fixture.path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close reopened WhatsApp runtime: %v", err)
		}
	})
	loadOfflineWhatsAppLogin(t, runtime, fixture.accountID)
	if _, err := runtime.db.Exec(`UPDATE local_account_lineage SET epoch=? WHERE network='whatsapp' AND account_id=?`, strings.Repeat("f", 48), fixture.accountID); err != nil {
		t.Fatal(err)
	}
	before := paidUploadRowsSnapshot(t, runtime.db)
	saved := readSavedUploadFromStore(t, runtime, fixture)
	if saved.Kind != "saved_blocked" || saved.Reason != "source_changed" || saved.Upload.BodyJSON != "" {
		t.Fatalf("stale source lineage returned saved upload %+v", saved)
	}
	if bodyJSON, err := runtime.ReadSavedPaidChatUpload(runtime.connectionID, runtime.generation,
		fixture.scope.ControlOrigin, fixture.scope.ActorID, fixture.scope.InstallationID, fixture.batchID); err != nil {
		t.Fatalf("offline source with stale lineage did not return its blocked status: %v", err)
	} else {
		requireSavedBlockedEnvelope(t, bodyJSON, runtime.connectionID, runtime.generation, fixture.batchID, "source_unavailable")
	}
	if after := paidUploadRowsSnapshot(t, runtime.db); after != before {
		t.Fatal("stale source read changed the original paid upload rows")
	}
}
