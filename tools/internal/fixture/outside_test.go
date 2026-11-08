package fixture

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A file outside the module is read through its symlink at the same path under the module's testdata/repository; a
// missing link, a copy, or a link to another file fails, naming the target the link needs.
func TestOutside(t *testing.T) {
	t.Parallel()
	repo := t.TempDir()
	Write(t, repo, map[string]string{
		"a/file.txt": "the repository's\n", "copied.txt": "c\n", "other.txt": "o\n", "unlinked.txt": "u\n",
		"tools/go.mod": "module m\n", "tools/testdata/repository/copied.txt": "c\n",
	})
	module := filepath.Join(repo, "tools")
	for link, target := range map[string]string{"a/file.txt": "../../../../a/file.txt", "other.txt": "../../../a/file.txt"} {
		at := filepath.Join(module, "testdata", "repository", filepath.FromSlash(link))
		if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(target, at); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct{ name, path, target, reaches string }{
		{name: "a symlink to the file", path: "a/file.txt"},
		{name: "no symlink", path: "unlinked.txt", target: "../../../unlinked.txt"},
		{name: "a copy", path: "copied.txt", target: "../../../copied.txt", reaches: "tools/testdata/repository/copied.txt"},
		{name: "a symlink to another file", path: "other.txt", target: "../../../other.txt", reaches: "a/file.txt"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got, err := outside(module, tc.path)
			if tc.target != "" {
				if err == nil || !strings.Contains(err.Error(), "by the target "+filepath.FromSlash(tc.target)) ||
					!strings.HasSuffix(err.Error(), filepath.FromSlash(tc.reaches)) {
					t.Fatalf("outside(%s) = %s, %v; want an error naming the target %s, and what the path reaches %q",
						tc.path, got, err, tc.target, tc.reaches)
				}
				return
			}
			if data, readErr := os.ReadFile(got); err != nil || readErr != nil || string(data) != "the repository's\n" {
				t.Fatalf("outside(%s) = %s, %v, reading %q (%v); want the repository's file", tc.path, got, err, data, readErr)
			}
			if inside, relErr := filepath.Rel(module, got); relErr != nil || !filepath.IsLocal(inside) {
				t.Errorf("outside(%s) = %s, outside the module %s", tc.path, got, module)
			}
		})
	}
}

// The module is the nearest folder at or above the test's that holds a go.mod.
func TestModuleRoot(t *testing.T) {
	t.Parallel()
	repo := t.TempDir()
	Write(t, repo, map[string]string{"m/go.mod": "module m\n", "m/a/b/x.go": "package b\n"})
	for _, dir := range []string{filepath.Join(repo, "m"), filepath.Join(repo, "m", "a", "b")} {
		if got, err := moduleRoot(dir); err != nil || got != filepath.Join(repo, "m") {
			t.Errorf("moduleRoot(%s) = %s, %v; want %s", dir, got, err, filepath.Join(repo, "m"))
		}
	}
	if got, err := moduleRoot(repo); err == nil {
		t.Errorf("moduleRoot above every go.mod = %s; want an error", got)
	}
}
