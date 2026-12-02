package slots_test

import (
	"go/ast"
	"go/types"
	"strings"
	"testing"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/analysistest"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/slots"
)

// analyzer reports, for each call of a function named give or pair, the places its value fills: "fills" and each
// part's place, or "fills no place".
var analyzer = &analysis.Analyzer{
	Name: "slotstest",
	Doc:  "reports the places what give and pair return fills",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); !ok || fn.Name() != "give" && fn.Name() != "pair" {
				return true
			}
			places, ok := slots.Find(pass.TypesInfo, call, stack)
			if !ok {
				pass.Reportf(call.Pos(), "fills no place")
				return true
			}
			var each []string
			for _, place := range places {
				to := "_"
				if place.To != nil {
					to = types.TypeString(place.To, types.RelativeTo(pass.Pkg))
				}
				each = append(each, types.TypeString(place.From, types.RelativeTo(pass.Pkg))+" into "+to)
			}
			pass.Reportf(call.Pos(), "fills %s", strings.Join(each, ", "))
			return true
		})
	}
	return nil, nil
}

func TestEachPlaceAValueGoesHasTheTypeItGivesIt(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), analyzer, "places")
}

// converting reports, for each call of a function named give, each conversion of what it returns (slots.ListConverted):
// "converts" and the conversion's types, or "converts to no place of any type".
var converting = &analysis.Analyzer{
	Name: "convertedtest",
	Doc:  "reports where what give returns is converted to a place of any type",
	Run: func(pass *analysis.Pass) (any, error) {
		for _, file := range pass.Files {
			ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
				call, ok := node.(*ast.CallExpr)
				if !ok {
					return true
				}
				if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); !ok || fn.Name() != "give" {
					return true
				}
				var each []string
				for _, place := range slots.ListConverted(pass.TypesInfo, call, stack) {
					each = append(each, types.TypeString(place.From, types.RelativeTo(pass.Pkg))+" to "+
						types.TypeString(place.To, types.RelativeTo(pass.Pkg)))
				}
				if each == nil {
					each = []string{"to no place of any type"}
				}
				pass.Reportf(call.Pos(), "converts %s", strings.Join(each, ", "))
				return true
			})
		}
		return nil, nil
	},
}

func TestAValueIsConvertedWhereItGoesToAPlaceOfAnyType(t *testing.T) {
	t.Parallel()
	analysistest.Run(t, fixture.PrepareListed(t, analysistest.TestData()), converting, "conversions")
}
