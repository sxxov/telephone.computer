package fixture_test

import (
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/tools/internal/fixture"
)

func TestWrite(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"a.txt": "a", "deep/er/b.txt": "b"})
	fixture.Write(t, root, map[string]string{"a.txt": "again"})
	for name, want := range map[string]string{"a.txt": "again", "deep/er/b.txt": "b"} {
		got, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
		if err != nil || string(got) != want {
			t.Errorf("%s = %q, %v; want %q", name, got, err, want)
		}
	}
}
