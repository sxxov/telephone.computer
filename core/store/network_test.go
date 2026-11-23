package store

import (
	"path/filepath"
	"testing"

	"telephone.computer/shared/harness/sink"
)

// A row a network's connector deletes leaves no copy of its bytes in the file or its WAL once closed.
func TestNetworkSQLiteErasesDeletedContent(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "network.sqlite")
	db, err := OpenNetwork(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx := t.Context()
	if _, err := db.ExecContext(ctx, `CREATE TABLE history(data BLOB NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	body := []byte(sink.Sentinel)
	if _, err := db.ExecContext(ctx, `INSERT INTO history VALUES (?)`, body); err != nil {
		t.Fatal(err)
	}
	if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
		t.Fatalf("the WAL holds none of the marker before deletion (%v)", err)
	}
	if _, err := db.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		t.Fatal(err)
	}
	if _, held, err := sink.FindSentinelInFile(path); err != nil || !held {
		t.Fatalf("the database holds none of the marker after checkpointing (%v)", err)
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM history`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{path, path + "-wal"} {
		if form, held, err := sink.FindSentinelInFile(file); err != nil || held {
			t.Errorf("%s after deletion and close holds marker: %t (%s), error: %v", filepath.Base(file), held, form, err)
		}
	}
}
