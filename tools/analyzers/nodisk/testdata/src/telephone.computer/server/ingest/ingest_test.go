package ingest

import (
	"os"
	"path/filepath"
	"testing"
)

// A test may write its own files, in its temporary folder.
func TestWrites(t *testing.T) {
	if err := os.WriteFile(filepath.Join(t.TempDir(), "window"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
}
