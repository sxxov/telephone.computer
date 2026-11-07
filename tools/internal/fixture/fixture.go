// Package fixture writes the file trees, git repositories and schema files that tests build their fixtures from.
package fixture

import (
	"os"
	"path/filepath"
	"testing"
)

// Write writes files, slash-separated paths relative to root mapped to their contents, under root, making folders as
// needed. A file that exists is replaced. It fails the test on any error.
func Write(t testing.TB, root string, files map[string]string) {
	t.Helper()
	for name, content := range files {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
