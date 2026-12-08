package layout

import (
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
)

// rules are every rule these tests hold, as lint.yml's layout section names them.
var rules = []string{"mounts", "sharedowners", "testsubject"}

// repository holds the repository's Go files, parsed once for every test here. The walk starts at
// fixture.FindRepositoryRoot, so go test's cache keys none of what it reads, and the gate's uncached run rechecks it.
var repository struct {
	once  sync.Once
	files []goFile
	err   error
}

// readRepository returns the repository's Go files under sides.
func readRepository(t *testing.T) []goFile {
	t.Helper()
	repository.once.Do(func() {
		repository.files, repository.err = readGoFiles(os.DirFS(fixture.FindRepositoryRoot(t)))
	})
	if repository.err != nil {
		t.Fatal(repository.err)
	}
	if repository.files == nil {
		t.Fatal("no Go files under " + strings.Join(sides, ", "))
	}
	return repository.files
}

// readFixture returns the Go files of fsys under sides, as readRepository does the repository's.
func readFixture(t *testing.T, fsys fstest.MapFS) []goFile {
	t.Helper()
	files, err := readGoFiles(fsys)
	if err != nil {
		t.Fatal(err)
	}
	return files
}

// failOnFindings fails the test on each finding, and on a rule of lint.yml's layout section that these tests do not
// hold.
func failOnFindings(t *testing.T, found []findings.Finding) {
	t.Helper()
	if err := scope.Lint.CheckRules("layout", rules); err != nil {
		t.Error(err)
	}
	for _, finding := range found {
		t.Errorf("%s", finding)
	}
}

// formatFindings returns each finding as its rule, its position and its message up to the remedy, in order.
func formatFindings(found []findings.Finding) []string {
	var out []string
	for _, f := range found {
		fault, _, _ := strings.Cut(f.Message, ": ")
		out = append(out, f.Rule+" @ "+f.Pos+": "+fault)
	}
	slices.Sort(out)
	return out
}

func makeGoFile(pkg, body string) *fstest.MapFile {
	return &fstest.MapFile{Data: []byte("package " + pkg + "\n" + body + "\n")}
}

// The walk reads what the go command builds: a file in testdata, or one whose name or folder starts with a dot or an
// underscore, is no file of the tree.
func TestTheWalkReadsWhatTheGoCommandBuilds(t *testing.T) {
	t.Parallel()
	fsys := fstest.MapFS{
		"core/store/store.go":          makeGoFile("store", ""),
		"core/store/store_test.go":     makeGoFile("store", ""),
		"core/store/_scratch.go":       makeGoFile("store", ""),
		"core/store/.hidden.go":        makeGoFile("store", ""),
		"core/store/testdata/fixed.go": makeGoFile("fixed", ""),
		"core/_old/old.go":             makeGoFile("old", ""),
		"core/store/notes.txt":         &fstest.MapFile{},
		"elsewhere/x.go":               makeGoFile("x", ""),
	}
	var got []string
	for _, f := range readFixture(t, fsys) {
		got = append(got, f.path)
	}
	if want := []string{"core/store/store.go", "core/store/store_test.go"}; !slices.Equal(got, want) {
		t.Errorf("read %q, want %q", got, want)
	}
}
