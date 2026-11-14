// Package fixture writes the file trees, git repositories and schema files that tests build their fixtures from.
package fixture

import (
	"path/filepath"
	"testing"

	"telephone.computer/tools/internal/files"
)

// Write writes contents, slash-separated paths relative to root mapped to their contents, under root, as files.Write
// does: making folders as needed, and replacing a file that exists. It fails the test on any error.
func Write(t testing.TB, root string, contents map[string]string) {
	t.Helper()
	for name, content := range contents {
		if err := files.Write(filepath.Join(root, filepath.FromSlash(name)), []byte(content)); err != nil {
			t.Fatal(err)
		}
	}
}
