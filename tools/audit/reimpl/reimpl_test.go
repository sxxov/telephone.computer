package reimpl_test

import (
	"go/constant"
	"go/types"
	"slices"
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"
	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/audit/reimpl"
	"telephone.computer/tools/internal/scope"
)

func TestReimpl(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, analysistest.TestData(), reimpl.Analyzer,
		"telephone.computer/server/push", "telephone.computer/core/search")
}

// Bounds is the shared module's exported integer constants, outside generated code: a bound added there is counted
// when another module declares it again.
func TestBoundsMatchShared(t *testing.T) {
	t.Parallel()
	pkgs, err := packages.Load(&packages.Config{Mode: packages.NeedName | packages.NeedTypes}, scope.Root+"/shared/...")
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, pkg := range pkgs {
		if scope.Generated(pkg.PkgPath) || pkg.Types == nil {
			continue
		}
		for _, name := range pkg.Types.Scope().Names() {
			if c, ok := pkg.Types.Scope().Lookup(name).(*types.Const); ok && c.Exported() && c.Val().Kind() == constant.Int {
				names = append(names, name)
			}
		}
	}
	slices.Sort(names)
	if !slices.Equal(names, reimpl.Bounds) {
		t.Fatalf("shared's exported integer constants are %v, but reimpl.Bounds is %v", names, reimpl.Bounds)
	}
}
