package reimpl_test

import (
	"go/constant"
	"go/types"
	"maps"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"
	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint/reimpl"
)

// The samples cover the core, the server, each owner (which its own rules exempt), a shared package that owns
// nothing reimpl guards, and the one package whose tests may name digest.StoredValue.
func TestReimpl(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), reimpl.Analyzer,
		"telephone.computer/server/push", "telephone.computer/core/search", "telephone.computer/core/flows/upgrade",
		"telephone.computer/shared/canon",
		"telephone.computer/shared/digest", "telephone.computer/shared/migrate", "telephone.computer/shared/tokenizer",
		"telephone.computer/shared/sensitive", "telephone.computer/shared/window")
}

// Bounds is the shared module's exported integer constants, outside generated code, each with its package: a bound
// added there is counted when another package declares it again.
func TestBoundsMatchShared(t *testing.T) {
	t.Parallel()
	pkgs, err := packages.Load(&packages.Config{Mode: packages.NeedName | packages.NeedTypes}, scope.Root+"/shared/...")
	if err != nil {
		t.Fatal(err)
	}
	bounds := map[string]string{}
	for _, pkg := range pkgs {
		if scope.IsGenerated(pkg.PkgPath) || pkg.Types == nil {
			continue
		}
		for _, name := range pkg.Types.Scope().Names() {
			if c, ok := pkg.Types.Scope().Lookup(name).(*types.Const); ok && c.Exported() && c.Val().Kind() == constant.Int {
				bounds[name] = pkg.PkgPath
			}
		}
	}
	if !maps.Equal(bounds, reimpl.Bounds) {
		t.Fatalf("shared's exported integer constants are %v, but reimpl.Bounds is %v", bounds, reimpl.Bounds)
	}
}
