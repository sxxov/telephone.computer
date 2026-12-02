package holds_test

import (
	"go/ast"
	"go/types"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/holds"
)

// analyzer reports each declared type, and each type a function's result names, that holds a Target: "every" when
// it does through any field, "reflected" through the fields reflection reaches, "own" through any field but only the
// package's own named types, "returning" as every does and through a function's results too.
var analyzer = &analysis.Analyzer{
	Name: "holdstest",
	Doc:  "reports the types that hold a Target",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	target := func(t types.Type) bool {
		named, ok := types.Unalias(t).(*types.Named)
		return ok && named.Obj().Name() == "Target"
	}
	finders := []struct {
		rule string
		find *holds.Finder
	}{
		{"every", holds.New(target, holds.MatchEveryField, holds.MatchEveryNamed)},
		{"reflected", holds.New(target, holds.MatchReflected, holds.MatchEveryNamed)},
		{"own", holds.New(target, holds.MatchEveryField, func(named *types.Named) bool { return named.Obj().Pkg() == pass.Pkg })},
		{"returning", holds.New(target, holds.MatchEveryField, holds.MatchEveryNamed).FollowResults()},
	}
	for _, file := range pass.Files {
		ast.Inspect(file, func(node ast.Node) bool {
			var at ast.Node
			var t types.Type
			switch node := node.(type) {
			case *ast.TypeSpec:
				at, t = node.Name, pass.TypesInfo.Defs[node.Name].Type()
			case *ast.FuncDecl:
				at, t = node.Name, pass.TypesInfo.Defs[node.Name].(*types.Func).Signature().Results()
			default:
				return true
			}
			for _, finder := range finders {
				held := finder.find.Find(t)
				if again := finder.find.Find(t); again != held { // asked again, it answers from what it remembers
					pass.Reportf(at.Pos(), "%s answers again otherwise", finder.rule)
				}
				if held != nil {
					pass.Reportf(at.Pos(), "%s holds %s", finder.rule, types.TypeString(held, types.RelativeTo(pass.Pkg)))
				}
			}
			return true
		})
	}
	return nil, nil
}

func TestATypeHoldsWhatItsPartsHold(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), analyzer, "kinds")
}

// A Finder remembers its answers, so FollowResults, which changes what it answers, refuses a Finder that has answered.
func TestReturningRefusesAFinderThatAnswered(t *testing.T) {
	t.Parallel()
	finder := holds.New(func(types.Type) bool { return false }, holds.MatchEveryField, holds.MatchEveryNamed)
	_ = finder.Find(types.Typ[types.Int])
	defer func() {
		if recover() == nil {
			t.Fatal("Returning after In did not panic")
		}
	}()
	finder.FollowResults()
}
