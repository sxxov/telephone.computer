package main

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/workspace"
)

// readPinned writes a workspace of core and tools that both import example.test/dep and require its v1.0.0. Its v1.0.0
// and v1.1.0 are folders each go.mod replaces them with, so no module is downloaded.
func readPinned(t *testing.T) string {
	t.Helper()
	root := makeOffline(t)
	replaces := "\nreplace (\n\texample.test/dep v1.0.0 => ../dep/v1.0.0\n\texample.test/dep v1.1.0 => ../dep/v1.1.0\n)\n"
	files := map[string]string{"go.work": "go 1.27.0\n\nuse (\n\t./core\n\t./tools\n)\n"}
	for _, module := range []string{"core", "tools"} {
		files[module+"/go.mod"] = "module example.test/" + module + "\n\ngo 1.27.0\n\nrequire example.test/dep v1.0.0\n" + replaces
		files[module+"/"+module+".go"] = "package " + module + "\n\nimport \"example.test/dep\"\n\n// V is dep's.\nconst V = dep.V\n"
	}
	for _, version := range []string{"v1.0.0", "v1.1.0"} {
		files["dep/"+version+"/go.mod"] = "module example.test/dep\n\ngo 1.27.0\n"
		files["dep/"+version+"/dep.go"] = "package dep\n\n// V is the version.\nconst V = \"" + version + "\"\n"
	}
	fixture.Write(t, root, files)
	return root
}

// bump makes tools require example.test/dep v1.1.0, which the workspace then builds core with too.
func bump(t *testing.T, root string) {
	t.Helper()
	mod := strings.Replace(readFile(t, root, "tools/go.mod"), "dep v1.0.0\n", "dep v1.1.0\n", 1)
	fixture.Write(t, root, map[string]string{"tools/go.mod": mod})
}

// A bump in tools that moves what the workspace builds the core with fails the check, which names the version core
// would require and changes no go.mod; tidy then writes it into core/go.mod.
func TestCheckFailsWhenToolsMovesTheCore(t *testing.T) {
	root := readPinned(t)
	if code, out := runTidy(t, root, Tidy{Check: true}); code != 0 {
		t.Fatalf("check where both modules require v1.0.0: exit %d:\n%s", code, out)
	}
	bump(t, root)
	core, tools := readFile(t, root, "core/go.mod"), readFile(t, root, "tools/go.mod")
	code, out := runTidy(t, root, Tidy{Check: true})
	want := "core/go.mod: go work sync would require what the workspace builds:\n\texample.test/dep v1.0.0 => v1.1.0\n"
	if code != 1 || !strings.Contains(out, want) {
		t.Fatalf("check after tools moved to v1.1.0: exit %d, want 1 and %q:\n%s", code, want, out)
	}
	if strings.Contains(out, "tools/go.mod") {
		t.Errorf("check blames tools/go.mod, which already requires what the workspace builds:\n%s", out)
	}
	if readFile(t, root, "core/go.mod") != core || readFile(t, root, "tools/go.mod") != tools {
		t.Fatalf("check changed a go.mod:\n%s\n%s", readFile(t, root, "core/go.mod"), readFile(t, root, "tools/go.mod"))
	}
	if code, out := runTidy(t, root, Tidy{}); code != 0 {
		t.Fatalf("tidy: exit %d:\n%s", code, out)
	}
	if mod := readFile(t, root, "core/go.mod"); !strings.Contains(mod, "require example.test/dep v1.1.0\n") {
		t.Fatalf("tidy left core/go.mod requiring another version:\n%s", mod)
	}
	if code, out := runTidy(t, root, Tidy{Check: true}); code != 0 {
		t.Fatalf("check after tidy: exit %d:\n%s", code, out)
	}
}

func TestDryRunSyncsNothing(t *testing.T) {
	root := readPinned(t)
	bump(t, root)
	before := readFile(t, root, "core/go.mod")
	if code, out := runTidy(t, root, Tidy{DryRun: true}); code != 0 || !strings.Contains(out, "tidy: go work sync") {
		t.Fatalf("dry run: exit %d:\n%s", code, out)
	}
	if after := readFile(t, root, "core/go.mod"); after != before {
		t.Fatalf("dry run changed core/go.mod:\n%s", after)
	}
}

// A replace by a relative folder outside the repository would point the copy the check syncs beside itself.
func TestCheckRefusesAReplaceOutsideTheRepository(t *testing.T) {
	root := readPinned(t)
	fixture.Write(t, filepath.Dir(root), map[string]string{
		"dep/go.mod": "module example.test/dep\n\ngo 1.27.0\n",
		"dep/dep.go": "package dep\n\n// V is outside.\nconst V = \"outside\"\n",
	})
	fixture.Write(t, root, map[string]string{"go.work": readFile(t, root, "go.work") + "\nreplace example.test/dep v1.0.0 => ../dep\n"})
	if code, out := runTidy(t, root, Tidy{Check: true}); code != 2 || !strings.Contains(out, "outside the repository") {
		t.Fatalf("check with a replace outside the repository: exit %d:\n%s", code, out)
	}
}

// An interrupt while the check syncs its copy stops the go command, and the copy is removed: the temporary folder
// holds nothing after.
func TestAnInterruptedCheckLeavesNoCopy(t *testing.T) {
	root := readPinned(t)
	temp := t.TempDir()
	t.Setenv("TMPDIR", temp)
	tidy := Tidy{Root: root, Out: io.Discard, Check: true}
	modules, err := tidy.listModules(workspace.Default)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := tidy.syncCopy(ctx, workspace.Default, modules); !errors.Is(err, context.Canceled) {
		t.Fatalf("an interrupted sync = %v, want context.Canceled", err)
	}
	if left, err := os.ReadDir(temp); err != nil || len(left) > 0 {
		t.Fatalf("the temporary folder holds %v, %v; want nothing", left, err)
	}
}
