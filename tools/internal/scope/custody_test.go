package scope_test

import (
	"maps"
	"slices"
	"strings"
	"testing"

	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/internal/scope"
)

// A custody file is one under a custody folder or a custody file itself, or one named for erasure anywhere; a folder
// is matched element by element.
func TestIsCustodyFile(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		file string
		want bool
	}{
		{"server/ingest/pipeline.go", true},
		{"server/llm/gen/llm.pb.go", true},
		{"core/doorbell/doorbell.go", true},
		{"server/identity/signin_test.go", true},
		{"core/replay/scrub_text.go", true},
		{"tools/internal/given/calls.go", true},
		{"mise.lock", true},
		{"lint.yml", true},
		{"tools/internal/scope/confine.go", true},
		{"tools/lint/opaque/opaque_test.go", true},
		{"tools/lint/golangci/testdata/go.mod", true},
		{"tools/internal/rules/rules.go", true},
		{"android/gradle/verification-metadata.xml", true},
		{"server/chats/forget.go", true},
		{"core/store/erase_test.go", true},
		{"core/store/Erase.sql", true},
		{"core/networks/whatsapp/testdata/upgrade/mautrix-go-v0.33.0/data/core.sqlite", true},
		{"core/networks/whatsapp/testdata/phone-sends/recording.jsonl.review", true},
		{"core/networks/whatsapp/client.go", false},
		{"server/ingestion/x.go", false},
		{"core/bridge/intent.go", false},
		{"core/go.sum", false},
		{"tools/cmd/tickets/main.go", false},
		{"android/gradle/libs.versions.toml", false},
	} {
		if got := scope.IsCustodyFile(tc.file); got != tc.want {
			t.Errorf("IsCustodyFile(%q) = %v, want %v", tc.file, got, tc.want)
		}
	}
}

// Custody covers the code that feeds it: a package under tools/internal that a custody package of the tools module
// imports, directly or through another such package, is custody too, so a change to what an analyzer that holds
// custody reads goes to the security review as a change to the analyzer does. An analyzer that rules imports to run it
// is not fed by rules, so only tools/internal's imports are followed.
func TestCustodyCoversTheToolsItsToolsImport(t *testing.T) {
	t.Parallel()
	pkgs, err := packages.Load(&packages.Config{Mode: packages.NeedName | packages.NeedImports}, scope.Tools+"/...")
	if err != nil {
		t.Fatal(err)
	}
	byPath := map[string]*packages.Package{}
	for _, pkg := range pkgs {
		for _, problem := range pkg.Errors { // a package that does not list hides its imports
			t.Fatalf("%s does not load: %v", pkg.PkgPath, problem)
		}
		byPath[pkg.PkgPath] = pkg
	}
	internal := scope.Tools + "/internal"
	missing := map[string][]string{}
	seen := map[string]bool{}
	var visit func(pkg *packages.Package)
	visit = func(pkg *packages.Package) {
		for imported := range pkg.Imports {
			if !scope.IsWithin(imported, internal) {
				continue
			}
			if folder := scope.ShortenPath(imported); !scope.IsCustodyFile(folder) {
				missing[folder] = append(missing[folder], scope.ShortenPath(pkg.PkgPath))
			}
			if !seen[imported] && byPath[imported] != nil {
				seen[imported] = true
				visit(byPath[imported])
			}
		}
	}
	for _, pkg := range pkgs {
		if scope.IsCustodyFile(scope.ShortenPath(pkg.PkgPath)) {
			visit(pkg)
		}
	}
	for _, folder := range slices.Sorted(maps.Keys(missing)) {
		t.Errorf("%s feeds custody, imported by %s, but lint.yml's custody does not list it", folder,
			strings.Join(slices.Compact(slices.Sorted(slices.Values(missing[folder]))), ", "))
	}
}
