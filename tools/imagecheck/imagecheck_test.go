package imagecheck

import (
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/workspace"
)

// root is the repository's root, from this package's folder.
const root = "../.."

// workspaceFiles are the files a workspace build reads before any source: go.work and go.work.sum, then each module's
// go.mod and go.sum, as the repository holds them (a module with no dependency has no go.sum).
func workspaceFiles() ([]string, error) {
	modules, err := workspace.Modules(root)
	if err != nil {
		return nil, err
	}
	files := []string{"go.work", "go.work.sum"}
	for _, module := range modules {
		files = append(files, path.Join(module, "go.mod"), path.Join(module, "go.sum"))
	}
	var present []string
	for _, file := range files {
		if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(file))); err == nil {
			present = append(present, file)
		} else if !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
	}
	return present, nil
}

// Each file a workspace build reads is in the build context by name: Dockerfile.dockerignore has its literal
// exception, or its module's folder's.
func TestTheServerImageCarriesEveryWorkspaceModulesGoFiles(t *testing.T) {
	t.Parallel()
	files, err := workspaceFiles()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(files, "server/go.mod") {
		t.Fatalf("go.work's files are %q: the server's module is missing, so this test reads the wrong go.work", files)
	}
	ignore, err := os.ReadFile(filepath.Join(root, "server", "Dockerfile.dockerignore"))
	if err != nil {
		t.Fatal(err)
	}
	var lines []string
	for line := range strings.Lines(string(ignore)) {
		lines = append(lines, strings.TrimSpace(line))
	}
	for _, file := range files {
		if !slices.Contains(lines, "!"+file) && !slices.Contains(lines, "!"+path.Dir(file)+"/") {
			t.Errorf("server/Dockerfile.dockerignore names neither !%s nor !%s/, so the image's build lacks it", file,
				path.Dir(file))
		}
	}
}
