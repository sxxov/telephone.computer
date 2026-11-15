package store_test

import (
	"database/sql"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/server/store"
	"telephone.computer/server/store/storetest"
	"telephone.computer/shared/logtest"
)

// holds reads the file at path, and says whether it holds the sentinel, in which form: no file holds nothing.
func holds(path string) (string, bool, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return "", false, nil
	} else if err != nil {
		return "", false, err
	}
	form, held := logtest.Holds(string(b))
	return form, held, nil
}

// A deleted row's bytes leave a tenant file: each page that held them is zeroed as it is freed (secure_delete), so the
// WAL takes zeroed pages alone, and the file once they are checkpointed into it. The text is longer than a page, so
// it spills onto overflow pages, which secure_delete=fast would free as they were. The file holds the text first, from
// a checkpoint, so the scan is seen to find it; the file stays open from the delete to the WAL's scan.
func TestADeletedRowLeavesTheTenantFileAndItsWAL(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "tenant.db")
	f, err := store.OpenTenant(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	// Closing checkpoints the WAL into the file, and removes it.
	if err := errors.Join(storetest.AddRows(t.Context(), f, strings.Repeat(logtest.Sentinel+" ", 200)), f.Close()); err != nil {
		t.Fatal(err)
	}
	if _, held, err := holds(path); err != nil || !held {
		t.Fatalf("the file holds none of the row to begin with (%v)", err)
	}
	if f, err = store.OpenTenant(t.Context(), path); err != nil {
		t.Fatal(err)
	}
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.ExecContext(t.Context(), "DELETE FROM rows")
		return err
	}); err != nil {
		t.Fatal(err)
	}
	wal, _ := store.SideFiles(path)
	if form, held, err := holds(wal); err != nil || held {
		t.Errorf("the WAL holds the deleted row (%s), %v", form, err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	if form, held, err := holds(path); err != nil || held {
		t.Errorf("after a checkpoint, the file holds the deleted row (%s), %v", form, err)
	}
}
