package image

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/workspace"
)

// ignoreFile is the server image's build context, as an allowlist, from the repository's root.
const ignoreFile = "server/Dockerfile.dockerignore"

// listWorkspaceFiles returns the files a workspace build reads before any source: go.work and go.work.sum, then each
// module's go.mod and go.sum, as the repository holds them (a module with no dependency has no go.sum). It reads
// go.work, and stats each file it returns, through fixture.FindOutside. A module gains a go.sum only with a requirement
// in its go.mod, which reruns the test.
func listWorkspaceFiles(t *testing.T) []string {
	t.Helper()
	modules, err := workspace.ListModules(filepath.Dir(fixture.FindOutside(t, "go.work")))
	if err != nil {
		t.Fatal(err)
	}
	files := []string{"go.work", "go.work.sum"}
	for _, module := range modules {
		files = append(files, path.Join(module, "go.mod"), path.Join(module, "go.sum"))
	}
	var present []string
	for _, file := range files {
		_, err := os.Stat(filepath.Join(fixture.FindRepositoryRoot(t), filepath.FromSlash(file)))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		fixture.FindOutside(t, file)
		present = append(present, file)
	}
	return present
}

// checkContext reports each of files that lines, the allowlist's, leave out of the build context: a file is in it by
// its literal exception, !<file>, or its module's folder's, !<module>/. A pattern names no file here, though Docker may
// read it as naming one.
func checkContext(files, lines []string) []string {
	named := map[string]bool{}
	for _, line := range lines {
		named[strings.TrimSpace(line)] = true
	}
	var out []string
	for _, file := range files {
		if !named["!"+file] && !named["!"+path.Dir(file)+"/"] {
			out = append(out, fmt.Sprintf("%s names neither !%s nor !%s/, so the image's build lacks it", ignoreFile,
				file, path.Dir(file)))
		}
	}
	return out
}

// Each file a workspace build reads is in the build context by name: Dockerfile.dockerignore has its literal
// exception, or its module's folder's.
func TestTheServerImageCarriesEveryWorkspaceModulesGoFiles(t *testing.T) {
	t.Parallel()
	files := listWorkspaceFiles(t)
	if !slices.Contains(files, "server/go.mod") {
		t.Fatalf("go.work's files are %q: the server's module is missing, so this test reads the wrong go.work", files)
	}
	ignore, err := os.ReadFile(fixture.FindOutside(t, ignoreFile))
	if err != nil {
		t.Fatal(err)
	}
	for _, problem := range checkContext(files, strings.Split(string(ignore), "\n")) {
		t.Error(problem)
	}
}

// A module file is in the build context by its literal exception or its module's folder's; one with neither, or named
// only by a pattern, is missing.
func TestModuleFilesFailWhenTheAllowlistLacksThemOrNamesThemByAPattern(t *testing.T) {
	t.Parallel()
	files := []string{"go.work", "go.work.sum", "evals/go.mod", "evals/go.sum", "server/go.mod", "server/go.sum"}
	missing := ignoreFile + " names neither !evals/go.sum nor !evals/, so the image's build lacks it"
	for name, tc := range map[string]struct {
		lines []string
		want  string
	}{
		"each by name or its module's folder": {
			[]string{"*", "!go.work", "!go.work.sum", "!evals/go.mod", "!evals/go.sum", "!server/"}, "",
		},
		"a missing go.sum": {[]string{"*", "!go.work", "!go.work.sum", "!evals/go.mod", "!server/"}, missing},
		"a pattern line":   {[]string{"*", "!go.work", "!go.work.sum", "!evals/go.mod", "!*/go.sum", "!server/"}, missing},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if got := strings.Join(checkContext(files, tc.lines), "\n"); got != tc.want {
				t.Errorf("got  %s\nwant %s", got, tc.want)
			}
		})
	}
}
