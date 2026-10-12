package localmatrix

import (
	"context"
	"database/sql"
	"path/filepath"
	"reflect"
	"testing"

	_ "github.com/mattn/go-sqlite3"
	"go.mau.fi/util/dbutil"
)

func TestPaidChatUploadMigrationPreservesPreparationAndAddsBoundedReplayMetadata(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "paid-chat-upload-migration.db")
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:10], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-010: %v", err)
	}
	var version int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&version); err != nil || version != 10 {
		t.Fatalf("pre-migration schema version=%d, %v; want 10", version, err)
	}
	seedSchemaEightRows(t, ctx, db)
	legacyRows := readLegacyRows(t, ctx, db)
	store := &Store{db: db, connectionID: legacyConnectionID}
	window, err := store.OpenUploadWindow(ctx, "whatsapp", "account-a", 0)
	if err != nil || window == nil {
		t.Fatalf("create schema10 upload window: window=%+v err=%v", window, err)
	}
	scopeID, err := insertPaidPreparationFixture(ctx, db, window.ID)
	if err != nil {
		t.Fatalf("seed schema10 preparation scope/window/member: %v", err)
	}
	before := readPaidPreparationFixture(t, ctx, db, scopeID, window.ID)

	store, err = NewStore(ctx, db)
	if err != nil {
		t.Fatalf("migrate populated schema10 to latest: %v", err)
	}
	if store.ConnectionID() != legacyConnectionID {
		t.Fatalf("connection identity changed: %q", store.ConnectionID())
	}
	var latest int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&latest); err != nil || latest != 17 {
		t.Fatalf("migrated schema version=%d, %v; want 17", latest, err)
	}
	assertLocalSchemaCompatibility(t, ctx, db, 17)
	if rows := readLegacyRows(t, ctx, db); rows != legacyRows {
		t.Fatalf("owner-local history changed during migration\nbefore: %+v\nafter:  %+v", legacyRows, rows)
	}
	if after := readPaidPreparationFixture(t, ctx, db, scopeID, window.ID); !reflect.DeepEqual(after, before) {
		t.Fatalf("preparation rows changed during migration\nbefore: %+v\nafter:  %+v", before, after)
	}
	var uploadDisposition sql.NullString
	if err := db.QueryRowContext(ctx, `SELECT upload_disposition FROM local_paid_prep_member WHERE scope_id=? AND window_id=? AND sequence=3`, scopeID, window.ID).Scan(&uploadDisposition); err != nil || uploadDisposition.Valid {
		t.Fatalf("new upload disposition=%+v, %v; want NULL for existing member", uploadDisposition, err)
	}
	assertPaidUploadSchema(t, ctx, db, scopeID, window.ID)
}

func TestPaidChatTerminalMigrationPreservesPendingUploadAndMakesAcceptanceImmutable(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "paid-chat-terminal-migration.db")
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:13], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-013: %v", err)
	}
	seedSchemaEightRows(t, ctx, db)
	store := &Store{db: db, connectionID: legacyConnectionID}
	window, err := store.OpenUploadWindow(ctx, "whatsapp", "account-a", 0)
	if err != nil || window == nil {
		t.Fatalf("create v13 upload window: window=%+v err=%v", window, err)
	}
	scopeID, err := insertPaidPreparationFixture(ctx, db, window.ID)
	if err != nil {
		t.Fatalf("seed v13 paid preparation: %v", err)
	}
	const batchID = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	const batchInsert = `INSERT INTO local_paid_upload_batch(batch_id,scope_id,window_id,subset_after,subset_through,encoder_version,
		connection_generation,session_id,reservation_id,worker_fence,lease_id,lease_generation,body_sha256,body_bytes,observation_count,state)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'received')`
	if _, err := db.ExecContext(ctx, batchInsert, batchID, scopeID, window.ID, int64(0), int64(3), 1,
		legacyConnectionID, "session-retained", "reservation-retained", int64(7), "lease-retained", int64(2), legacyDigest, int64(64), int64(1)); err != nil {
		t.Fatalf("seed pending historical upload obligation: %v", err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_upload_member(batch_id,sequence,kind,event_id) VALUES(?,3,'event','legacy-event-a')`, batchID); err != nil {
		t.Fatalf("seed uploaded member identity: %v", err)
	}
	before := readPaidBatchMetadata(t, ctx, db, batchID)
	if err := wrapper.Child("local_schema_version", localUpgrades, nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply migration 014 to existing v13 upload: %v", err)
	}
	if got := readPaidBatchMetadata(t, ctx, db, batchID); !reflect.DeepEqual(got, before) {
		t.Fatalf("migration 014 changed existing upload obligation\nbefore: %+v\nafter:  %+v", before, got)
	}
	assertPaidTerminalSchema(t, ctx, db, batchID)
}

func readPaidBatchMetadata(t *testing.T, ctx context.Context, db *sql.DB, batchID string) []map[string]any {
	t.Helper()
	var rows *sql.Rows
	var err error
	rows, err = db.QueryContext(ctx, `SELECT * FROM local_paid_upload_batch WHERE batch_id=?`, batchID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	columns, err := rows.Columns()
	if err != nil {
		t.Fatal(err)
	}
	if !rows.Next() {
		t.Fatalf("upload batch %q missing: %v", batchID, rows.Err())
	}
	values := make([]any, len(columns))
	pointers := make([]any, len(columns))
	for index := range values {
		pointers[index] = &values[index]
	}
	if err := rows.Scan(pointers...); err != nil {
		t.Fatal(err)
	}
	row := make(map[string]any, len(columns))
	for index, column := range columns {
		row[column] = values[index]
	}
	if rows.Next() {
		t.Fatalf("duplicate batch %q", batchID)
	}
	return []map[string]any{row}
}

func assertPaidTerminalSchema(t *testing.T, ctx context.Context, db *sql.DB, batchID string) {
	t.Helper()
	rows, err := db.QueryContext(ctx, `PRAGMA table_info(local_paid_upload_terminal)`)
	if err != nil {
		t.Fatal(err)
	}
	var columns []string
	for rows.Next() {
		var cid, notNull, primaryKey int
		var name, declaredType string
		var defaultValue any
		if err := rows.Scan(&cid, &name, &declaredType, &notNull, &defaultValue, &primaryKey); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		columns = append(columns, name)
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	want := []string{"batch_id", "lookup_binding", "upload_binding", "member_binding", "terminal_payload", "acceptance_id", "acceptance_digest"}
	if !reflect.DeepEqual(columns, want) {
		t.Fatalf("terminal columns=%v, want %v", columns, want)
	}
	var foreignParent string
	if err := db.QueryRowContext(ctx, `SELECT "table" FROM pragma_foreign_key_list('local_paid_upload_terminal') WHERE "from"='batch_id'`).Scan(&foreignParent); err != nil || foreignParent != "local_paid_upload_batch" {
		t.Fatalf("terminal batch parent=%q, %v", foreignParent, err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_upload_terminal
		(batch_id,lookup_binding,upload_binding,member_binding,terminal_payload,acceptance_id,acceptance_digest)
		VALUES(?,x'01',x'02',x'03','{}',?,?)`, batchID,
		"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
		"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"); err != nil {
		t.Fatalf("insert exact accepted metadata: %v", err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_paid_upload_terminal SET terminal_payload='{}' WHERE batch_id=?`, batchID); err == nil {
		t.Fatal("accepted terminal history update was allowed")
	}
}

func insertPaidPreparationFixture(ctx context.Context, db *sql.DB, windowID int64) (int64, error) {
	result, err := db.ExecContext(ctx, `INSERT INTO local_paid_prep_scope(control_origin,actor_id,installation_id,registration_id,source_link_id,
		owner_connection_id,local_connection_id,network,account_id,link_epoch,group_id,portal_id,assignment_id,
		group_access_revision,selection_revision,assignment_epoch,selection_mode)
		VALUES('https://control.example','actor-upload','installation-upload','registration-upload','link-upload',
		'owner-a',?,'whatsapp','account-a',?,'group-upload','portal-a','assignment-upload',1,2,3,'all')`,
		legacyConnectionID, legacyLinkEpoch)
	if err != nil {
		return 0, err
	}
	scopeID, err := result.LastInsertId()
	if err != nil {
		return 0, err
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_prep_window(scope_id,window_id,after_sequence,through_sequence,member_count,identity_digest)
		VALUES(?,?,0,7,1,?)`, scopeID, windowID, legacyDigest); err != nil {
		return 0, err
	}
	_, err = db.ExecContext(ctx, `INSERT INTO local_paid_prep_member(scope_id,window_id,sequence,kind,event_id,disposition)
		VALUES(?,?,3,'event','legacy-event-a','selected_candidate')`, scopeID, windowID)
	return scopeID, err
}

type paidPreparationFixture struct {
	scope   []map[string]any
	window  []map[string]any
	members []map[string]any
}

func readPaidPreparationFixture(t *testing.T, ctx context.Context, db *sql.DB, scopeID, windowID int64) paidPreparationFixture {
	t.Helper()
	var fixture paidPreparationFixture
	for query, destination := range map[string]*[]map[string]any{
		`SELECT * FROM local_paid_prep_scope WHERE scope_id=?`:                                                                                        &fixture.scope,
		`SELECT * FROM local_paid_prep_window WHERE scope_id=? AND window_id=?`:                                                                       &fixture.window,
		`SELECT scope_id,window_id,sequence,kind,event_id,disposition FROM local_paid_prep_member WHERE scope_id=? AND window_id=? ORDER BY sequence`: &fixture.members,
	} {
		var rows *sql.Rows
		var err error
		if query == `SELECT * FROM local_paid_prep_scope WHERE scope_id=?` {
			rows, err = db.QueryContext(ctx, query, scopeID)
		} else {
			rows, err = db.QueryContext(ctx, query, scopeID, windowID)
		}
		if err != nil {
			t.Fatal(err)
		}
		columns, err := rows.Columns()
		if err != nil {
			rows.Close()
			t.Fatal(err)
		}
		for rows.Next() {
			values := make([]any, len(columns))
			pointers := make([]any, len(columns))
			for index := range values {
				pointers[index] = &values[index]
			}
			if err := rows.Scan(pointers...); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			row := make(map[string]any, len(columns))
			for index, column := range columns {
				row[column] = values[index]
			}
			*destination = append(*destination, row)
		}
		if err := rows.Close(); err != nil {
			t.Fatal(err)
		}
	}
	return fixture
}

func assertPaidUploadSchema(t *testing.T, ctx context.Context, db *sql.DB, scopeID, windowID int64) {
	t.Helper()
	var batchColumns, memberColumns []string
	for table, destination := range map[string]*[]string{
		"local_paid_upload_batch":  &batchColumns,
		"local_paid_upload_member": &memberColumns,
	} {
		rows, err := db.QueryContext(ctx, `PRAGMA table_info(`+table+`)`)
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			var cid, notNull, primaryKey int
			var name, declaredType string
			var defaultValue any
			if err := rows.Scan(&cid, &name, &declaredType, &notNull, &defaultValue, &primaryKey); err != nil {
				rows.Close()
				t.Fatal(err)
			}
			*destination = append(*destination, name)
		}
		if err := rows.Close(); err != nil {
			t.Fatal(err)
		}
	}
	wantBatchColumns := []string{"batch_id", "scope_id", "window_id", "subset_after", "subset_through", "encoder_version", "connection_generation", "session_id", "reservation_id", "worker_fence", "lease_id", "lease_generation", "body_sha256", "body_bytes", "observation_count", "state"}
	wantMemberColumns := []string{"batch_id", "sequence", "kind", "event_id"}
	if !reflect.DeepEqual(batchColumns, wantBatchColumns) || !reflect.DeepEqual(memberColumns, wantMemberColumns) {
		t.Fatalf("upload metadata columns batch=%v member=%v", batchColumns, memberColumns)
	}
	var prepDisposition string
	if err := db.QueryRowContext(ctx, `SELECT sql FROM sqlite_master WHERE type='table' AND name='local_paid_prep_member'`).Scan(&prepDisposition); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_paid_prep_member SET upload_disposition='eligible' WHERE scope_id=? AND window_id=? AND sequence=3`, scopeID, windowID); err != nil {
		t.Fatalf("record valid upload disposition: %v", err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE local_paid_prep_member SET upload_disposition='raw_transcript' WHERE scope_id=? AND window_id=? AND sequence=3`, scopeID, windowID); err == nil {
		t.Fatal("unrecognized upload disposition was accepted")
	}

	const batchInsert = `INSERT INTO local_paid_upload_batch(batch_id,scope_id,window_id,subset_after,subset_through,encoder_version,
		connection_generation,session_id,reservation_id,worker_fence,lease_id,lease_generation,body_sha256,body_bytes,observation_count,state)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending')`
	const batchID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	replayKey := []any{scopeID, windowID, int64(0), int64(7), 1, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "session-a", "reservation-a", int64(9), "lease-a", int64(1), legacyDigest, int64(64), 2}
	if _, err := db.ExecContext(ctx, batchInsert, append([]any{batchID}, replayKey...)...); err != nil {
		t.Fatalf("insert valid upload batch metadata: %v", err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_upload_member(batch_id,sequence,kind,event_id) VALUES(?,3,'event','legacy-event-a')`, batchID); err != nil {
		t.Fatalf("insert valid upload member key: %v", err)
	}
	wrongScopeReplay := append([]any(nil), replayKey...)
	wrongScopeReplay[0] = scopeID + 1
	if _, err := db.ExecContext(ctx, batchInsert, append([]any{"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"}, wrongScopeReplay...)...); err == nil {
		t.Fatal("upload batch with an unowned preparation scope was accepted")
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_upload_member(batch_id,sequence,kind,event_id) VALUES(?,4,'event','legacy-event-a')`, batchID); err == nil {
		t.Fatal("duplicate batch event member was accepted")
	}
	if _, err := db.ExecContext(ctx, batchInsert, append([]any{"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"}, replayKey...)...); err == nil {
		t.Fatal("duplicate upload replay key was accepted")
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO local_paid_upload_member(batch_id,sequence,kind,event_id) VALUES('missing-batch',3,'event','orphan-event')`); err == nil {
		t.Fatal("upload member without a batch was accepted")
	}
	var bodies, transcripts int
	if err := db.QueryRowContext(ctx, `SELECT
		(SELECT COUNT(*) FROM pragma_table_info('local_paid_upload_batch') WHERE name IN ('body','raw_body','transcript','payload','raw_payload')),
		(SELECT COUNT(*) FROM pragma_table_info('local_paid_upload_member') WHERE name IN ('body','raw_body','transcript','payload','raw_payload'))`).Scan(&bodies, &transcripts); err != nil || bodies+transcripts != 0 {
		t.Fatalf("raw content columns count=%d, %v; want zero", bodies+transcripts, err)
	}
}

func TestPaidChatUploadMigrationRollsBackDispositionAndVersionOnBatchTableCollision(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "paid-chat-upload-rollback.db")
	db, err := sql.Open("sqlite3", path+"?_foreign_keys=on")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	defer func() { _ = db.Close() }()
	createNativeBaseForUpgradeTest(t, ctx, db)
	wrapper, err := dbutil.NewWithDB(db, "sqlite3")
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapper.Child("local_schema_version", localUpgrades[:10], nil).Upgrade(ctx); err != nil {
		t.Fatalf("apply actual embedded upgrades 001-010: %v", err)
	}
	seedSchemaEightRows(t, ctx, db)
	store := &Store{db: db, connectionID: legacyConnectionID}
	window, err := store.OpenUploadWindow(ctx, "whatsapp", "account-a", 0)
	if err != nil || window == nil {
		t.Fatalf("create schema10 upload window: window=%+v err=%v", window, err)
	}
	if _, err := insertPaidPreparationFixture(ctx, db, window.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `CREATE TABLE local_paid_upload_batch (collision_marker TEXT NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	var beforeVersion int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&beforeVersion); err != nil || beforeVersion != 10 {
		t.Fatalf("before collision version=%d, %v; want 10", beforeVersion, err)
	}
	var beforeDispositionColumn int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_table_info('local_paid_prep_member') WHERE name='upload_disposition'`).Scan(&beforeDispositionColumn); err != nil || beforeDispositionColumn != 0 {
		t.Fatalf("before collision disposition columns=%d, %v; want none", beforeDispositionColumn, err)
	}
	if _, err := NewStore(ctx, db); err == nil {
		t.Fatal("colliding v11 table did not fail migration")
	}
	var afterVersion, afterDispositionColumn int
	if err := db.QueryRowContext(ctx, `SELECT version FROM local_schema_version`).Scan(&afterVersion); err != nil || afterVersion != beforeVersion {
		t.Fatalf("after collision version=%d, %v; want unchanged %d", afterVersion, err, beforeVersion)
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM pragma_table_info('local_paid_prep_member') WHERE name='upload_disposition'`).Scan(&afterDispositionColumn); err != nil || afterDispositionColumn != beforeDispositionColumn {
		t.Fatalf("after collision disposition columns=%d, %v; want unchanged %d", afterDispositionColumn, err, beforeDispositionColumn)
	}
	var batchTables int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='local_paid_upload_batch'`).Scan(&batchTables); err != nil || batchTables != 1 {
		t.Fatalf("collision table count=%d, %v; want preexisting table", batchTables, err)
	}
}
