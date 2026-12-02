package reach_test

import (
	"fmt"
	"go/types"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/reach"
)

// refused are the methods the test analyzer refuses, of the test data's package methods: T's Value, which takes a
// value; P's Pointer, which takes a pointer; and G's Get, a generic type's.
var refused = [][2]string{{"T", "Value"}, {"P", "Pointer"}, {"G", "Get"}}

// analyzer reports each Use of refused in a package (reach.ListUses): its kind, its types and the method it reaches. It
// fails as reach.FindMethod does.
var analyzer = &analysis.Analyzer{
	Name: "reachtest",
	Doc:  "reports each place code can call methods.T's Value, methods.P's Pointer or methods.G's Get",
	Run: func(pass *analysis.Pass) (any, error) {
		var methods []*types.Func
		for _, m := range refused {
			fn, err := reach.FindMethod(pass.Pkg, "methods", m[0], m[1])
			if err != nil {
				return nil, err
			}
			if fn != nil {
				methods = append(methods, fn)
			}
		}
		for _, file := range pass.Files {
			for use := range reach.ListUses(pass.TypesInfo, file, methods...) {
				pass.Reportf(use.At.Pos(), "%s", describe(pass.Pkg, use))
			}
		}
		return nil, nil
	},
}

// describe says what use is, with each type as code in pkg names it.
func describe(pkg *types.Package, use reach.Use) string {
	name := func(t types.Type) string { return types.TypeString(t, types.RelativeTo(pkg)) }
	method := use.Method.Name()
	if use.Method != use.Method.Origin() {
		method += ", not by its Origin"
	}
	switch use.Kind {
	case reach.Selected:
		return "selects " + method
	case reach.Instantiated:
		return fmt.Sprintf("instantiates %s with %s, which has %s", use.At, name(use.Type), method)
	case reach.Converted:
		return fmt.Sprintf("converts %s to %s, which has %s", name(use.Type), name(use.To), method)
	}
	return fmt.Sprintf("a use of no kind (%d)", use.Kind)
}

func TestUsesFindsEachPlaceCodeCanCallARefusedMethod(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), analyzer, "uses")
}

// The run on a package that reaches a methods whose T.Value is renamed fails rather than refusing nothing; the run
// on one that reaches no methods passes. Both are in a second root, and sink.T keeps what the runs report instead
// of failing the test.
func TestMethodFailsWhereThePackageReachedHasNoSuchMethod(t *testing.T) {
	t.Parallel()
	run := &sink.T{TB: t}
	analysistest.Run(run, fixture.PrepareListed(t, filepath.Join(analysistest.TestData(), "missing")), analyzer, "uses", "alone")
	reports := run.End()
	want := "methods declares no T.Value: " + reach.ErrNoMethod.Error()
	if len(reports) != 1 || !strings.Contains(reports[0], "uses: ") || !strings.HasSuffix(reports[0], want) {
		t.Errorf("the runs over a methods with no T.Value reported %q; want one report, uses's: %s", reports, want)
	}
}
