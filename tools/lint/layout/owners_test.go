package layout

import (
	"fmt"
	"path"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/scope"
)

// listSharedPackages returns the folders of the packages under shared/ that stand alone: every one but shared itself,
// which holds only the tree's doc, and a private child, nested in another package's folder and imported only from
// there, which belongs to that package as database/gen is database's queries. A child code outside its parent's
// folder imports stands alone, whatever its parent's importers.
func listSharedPackages(files []goFile) []string {
	shared := scope.ShortenPath(scope.Shared)
	var dirs []string
	importers := map[string][]string{} // by a package's folder, the folders of the files that import it
	for _, f := range files {
		if dir := path.Dir(f.path); !f.isTest() && scope.IsWithin(dir, shared) && dir != shared && !slices.Contains(dirs, dir) {
			dirs = append(dirs, dir)
		}
		for _, p := range f.listImports() {
			if scope.IsWithin(p, scope.Root+"/"+shared) {
				importers[scope.ShortenPath(p)] = append(importers[scope.ShortenPath(p)], path.Dir(f.path))
			}
		}
	}
	slices.Sort(dirs)
	var standing []string
	for _, dir := range dirs {
		parent := findParentPackage(dir, dirs)
		if parent != "" && len(importers[dir]) > 0 &&
			!slices.ContainsFunc(importers[dir], func(from string) bool { return !scope.IsWithin(from, parent) }) {
			continue
		}
		standing = append(standing, dir)
	}
	return standing
}

// findParentPackage returns the nearest of dirs, packages' folders, that holds dir, or "" for none.
func findParentPackage(dir string, dirs []string) string {
	for parent := path.Dir(dir); parent != "." && parent != "/"; parent = path.Dir(parent) {
		if slices.Contains(dirs, parent) {
			return parent
		}
	}
	return ""
}

// findOneSidedPackages returns each side, core or server, that imports no shared package that stands alone
// (listSharedPackages). Its tests count, since the harness serves only tests. A package one side alone imports moves
// to that side, and one that only another shared package imports moves into its importer's folder.
func findOneSidedPackages(files []goFile) []findings.Finding {
	type importer struct{ side, dir string }
	packages := listSharedPackages(files)
	imported := map[importer]bool{}
	for _, f := range files {
		side := strings.Split(f.path, "/")[0]
		if side == scope.ShortenPath(scope.Shared) {
			continue
		}
		for _, p := range f.listImports() {
			imported[importer{side, scope.ShortenPath(p)}] = true
		}
	}
	var found []findings.Finding
	for _, dir := range packages {
		for _, side := range sides {
			if side != scope.ShortenPath(scope.Shared) && !imported[importer{side, dir}] {
				found = append(found, findings.Finding{
					Rule: "sharedowners",
					Pos:  dir,
					Message: fmt.Sprintf("nothing in %s imports %s: shared/ holds only what the core and the server "+
						"both import, so move it to its one importer", side, dir),
				})
			}
		}
	}
	return found
}

func TestEverySharedPackageIsImportedByTheCoreAndTheServer(t *testing.T) {
	failOnFindings(t, findOneSidedPackages(readRepository(t)))
}

// A package nested in another's folder stands alone once code outside that folder imports it, so both sides must
// import it as they do its parent; one only its parent's folder imports is the parent's, as its queries are.
func TestASharedPackageFailsWhenOneSideImportsNone(t *testing.T) {
	fsys := fstest.MapFS{
		"shared/shared.go":           makeGoFile("shared", ""),
		"shared/both/both.go":        makeGoFile("both", `import _ "telephone.computer/shared/both/rows"`),
		"shared/both/gen/gen.go":     makeGoFile("gen", ""),
		"shared/both/rows/rows.go":   makeGoFile("rows", ""),
		"shared/tests/tests.go":      makeGoFile("tests", ""),
		"shared/server/server.go":    makeGoFile("server", ""),
		"shared/inner/inner.go":      makeGoFile("inner", ""),
		"shared/both/both_test.go":   makeGoFile("both", `import _ "telephone.computer/shared/inner"`),
		"core/store/store.go":        makeGoFile("store", `import _ "telephone.computer/shared/both"`),
		"core/store/store_test.go":   makeGoFile("store", `import _ "telephone.computer/shared/tests"`),
		"server/chats/chats.go":      makeGoFile("chats", `import _ "telephone.computer/shared/both"`),
		"server/chats/gen.go":        makeGoFile("chats", `import _ "telephone.computer/shared/both/gen"`),
		"server/chats/chats_test.go": makeGoFile("chats", `import _ "telephone.computer/shared/tests"`),
		"server/state/state.go":      makeGoFile("state", `import _ "telephone.computer/shared/server"`),
	}
	want := []string{
		"sharedowners @ shared/both/gen: nothing in core imports shared/both/gen",
		"sharedowners @ shared/inner: nothing in core imports shared/inner",
		"sharedowners @ shared/inner: nothing in server imports shared/inner",
		"sharedowners @ shared/server: nothing in core imports shared/server",
	}
	if got := formatFindings(findOneSidedPackages(readFixture(t, fsys))); !slices.Equal(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
}
