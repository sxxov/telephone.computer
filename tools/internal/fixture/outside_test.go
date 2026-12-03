package fixture

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/shared/harness/sink"
)

// A file outside the module is read through its symlink at the same path under the module's testdata/repository,
// from a package's folder as a test is; a missing link, a copy, or a link to another file fails the test, naming the
// target the link needs. It changes the process's folder, so it runs alone.
func TestOutside(t *testing.T) {
	repo := t.TempDir()
	Write(t, repo, map[string]string{
		"go.work": "go 1.27\n", "a/file.txt": "the repository's\n", "copied.txt": "c\n", "other.txt": "o\n",
		"unlinked.txt": "u\n", "tools/go.mod": "module m\n", "tools/pkg/pkg_test.go": "package pkg\n",
		"tools/testdata/repository/copied.txt": "c\n",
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
	t.Chdir(filepath.Join(module, "pkg"))
	for _, tc := range []struct{ name, path, target, reaches string }{
		{name: "a symlink to the file", path: "a/file.txt"},
		{name: "no symlink", path: "unlinked.txt", target: "../../../unlinked.txt"},
		{name: "a copy", path: "copied.txt", target: "../../../copied.txt",
			reaches: "it reaches ../testdata/repository/copied.txt"},
		{name: "a symlink to another file", path: "other.txt", target: "../../../other.txt",
			reaches: "it reaches ../../a/file.txt"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fake := &sink.T{TB: t}
			got := FindOutside(fake, tc.path)
			reports := fake.End()
			if tc.target != "" {
				if len(reports) != 1 || !strings.Contains(reports[0], "by the target "+filepath.FromSlash(tc.target)) ||
					!strings.HasSuffix(reports[0], filepath.FromSlash(tc.reaches)) {
					t.Errorf("FindOutside(%s) reported %q; want one report naming the target %s, ending %q", tc.path,
						reports, tc.target, tc.reaches)
				}
				return
			}
			if data, err := os.ReadFile(got); len(reports) != 0 || err != nil || string(data) != "the repository's\n" {
				t.Fatalf("FindOutside(%s) = %s, reporting %q, reading %q (%v); want the repository's file", tc.path, got,
					reports, data, err)
			}
			if !isWithin(module, got) {
				t.Errorf("FindOutside(%s) = %s, outside the module %s", tc.path, got, module)
			}
		})
	}
}

// The module is the nearest folder at or above the test's that holds a go.mod, and the repository the nearest that
// holds a go.work.
func TestNearest(t *testing.T) {
	t.Parallel()
	repo := t.TempDir()
	Write(t, repo, map[string]string{"go.work": "go 1.27\n", "m/go.mod": "module m\n", "m/a/b/x.go": "package b\n"})
	module := filepath.Join(repo, "m")
	for _, tc := range []struct{ dir, marker, want string }{
		{dir: module, marker: "go.mod", want: module},
		{dir: filepath.Join(module, "a", "b"), marker: "go.mod", want: module},
		{dir: filepath.Join(module, "a", "b"), marker: "go.work", want: repo},
	} {
		if got, err := findNearest(tc.dir, tc.marker); err != nil || got != tc.want {
			t.Errorf("findNearest(%s, %s) = %s, %v; want %s", tc.dir, tc.marker, got, err, tc.want)
		}
	}
	if got, err := findNearest(repo, "go.mod"); err == nil {
		t.Errorf("nearest above every go.mod = %s; want an error", got)
	}
}
