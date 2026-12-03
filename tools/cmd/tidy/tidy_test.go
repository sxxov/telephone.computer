package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
)

// makeOffline makes the go command run offline, as in driver.MakeFixtureEnv, and returns a new folder for a repository.
// Tidy names the workspace itself where it needs one.
func makeOffline(t *testing.T) string {
	t.Helper()
	for _, entry := range driver.MakeFixtureEnv() {
		key, value, _ := strings.Cut(entry, "=")
		t.Setenv(key, value)
	}
	return t.TempDir()
}

// makeRepo writes a workspace of two modules, a and b, where b's own go.mod says nothing of a; b imports a when
// imports.
func makeRepo(t *testing.T, imports bool) string {
	t.Helper()
	root := makeOffline(t)
	files := map[string]string{
		"go.work":     "go 1.27.0\n\nuse (\n\t./a\n\t./b\n)\n",
		"a/go.mod":    "module example.test/a\n\ngo 1.27.0\n",
		"a/a.go":      "package a\n\n// A is a.\nconst A = 1\n",
		"b/go.mod":    "module example.test/b\n\ngo 1.27.0\n",
		"b/b.go":      "package b\n\n// B is b.\nconst B = 2\n",
		"b/b_test.go": "package b\n",
	}
	if imports {
		files["b/b_test.go"] = "package b\n\nimport (\n\t\"testing\"\n\n\t\"example.test/a\"\n)\n\n" +
			"func TestB(t *testing.T) {\n\tif a.A == B {\n\t\tt.Fatal(\"a is b\")\n\t}\n}\n"
	}
	fixture.Write(t, root, files)
	return root
}

func readFile(t *testing.T, root, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func runTidy(t *testing.T, root string, tidy Tidy) (int, string) {
	t.Helper()
	var out strings.Builder
	tidy.Root, tidy.Out = root, &out
	return tidy.Run(t.Context(), []string{"go.work"}), out.String()
}

// A module that imports another workspace module only through a test gets the replace and the require it needs.
func TestTidyReplacesAndRequires(t *testing.T) {
	root := makeRepo(t, true)
	if code, out := runTidy(t, root, Tidy{Check: true}); code != 1 || !strings.Contains(out, "b/go.mod: replaces") {
		t.Fatalf("check on an untidy workspace: exit %d:\n%s", code, out)
	}
	if code, out := runTidy(t, root, Tidy{}); code != 0 {
		t.Fatalf("tidy: exit %d:\n%s", code, out)
	}
	mod := readFile(t, root, "b/go.mod")
	for _, want := range []string{"replace example.test/a => ../a", "require example.test/a v0.0.0-00010101000000-000000000000"} {
		if !strings.Contains(mod, want) {
			t.Errorf("b/go.mod lacks %q:\n%s", want, mod)
		}
	}
	if strings.Contains(readFile(t, root, "a/go.mod"), "replace") {
		t.Errorf("a/go.mod gained a replace it does not need:\n%s", readFile(t, root, "a/go.mod"))
	}
	if code, out := runTidy(t, root, Tidy{Check: true}); code != 0 {
		t.Fatalf("check after tidy: exit %d:\n%s", code, out)
	}
}

// A replace to a workspace module the module no longer imports goes, and so does its require.
func TestTidyDropsWhatIsNoLongerImported(t *testing.T) {
	root := makeRepo(t, true)
	if code, out := runTidy(t, root, Tidy{}); code != 0 {
		t.Fatalf("tidy: exit %d:\n%s", code, out)
	}
	fixture.Write(t, root, map[string]string{"b/b_test.go": "package b\n"})
	if code, out := runTidy(t, root, Tidy{Check: true}); code != 1 || !strings.Contains(out, "-dropreplace=example.test/a") {
		t.Fatalf("check with a stale replace: exit %d:\n%s", code, out)
	}
	if code, out := runTidy(t, root, Tidy{}); code != 0 {
		t.Fatalf("tidy: exit %d:\n%s", code, out)
	}
	if mod := readFile(t, root, "b/go.mod"); strings.Contains(mod, "example.test/a") {
		t.Fatalf("b/go.mod still names a:\n%s", mod)
	}
}

// A require go mod tidy would drop fails the check even when the replaces are right.
func TestCheckRunsGoModTidy(t *testing.T) {
	root := makeRepo(t, false)
	fixture.Write(t, root, map[string]string{
		"b/go.mod": "module example.test/b\n\ngo 1.27.0\n\nrequire example.test/a v0.0.0-00010101000000-000000000000\n",
	})
	if code, out := runTidy(t, root, Tidy{Check: true}); code != 1 || !strings.Contains(out, "go mod tidy would change") {
		t.Fatalf("check with an unused require: exit %d:\n%s", code, out)
	}
}

func TestDryRunChangesNothing(t *testing.T) {
	root := makeRepo(t, true)
	before := readFile(t, root, "b/go.mod")
	code, out := runTidy(t, root, Tidy{DryRun: true})
	if code != 0 || !strings.Contains(out, "go mod edit -replace=example.test/a=../a") {
		t.Fatalf("dry run: exit %d:\n%s", code, out)
	}
	if after := readFile(t, root, "b/go.mod"); after != before {
		t.Fatalf("dry run changed b/go.mod:\n%s", after)
	}
}
