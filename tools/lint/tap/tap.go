// Package tap reports setting mautrix-whatsapp's connector.NewMC anywhere but the recorder's tap. NewMC is the hook
// that hands every whatsmeow event, raw, to whoever sets it, before the connector changes it. Only the recorder's tap
// may set it: recorder_tap.go in the WhatsApp network package, core/networks/whatsapp, or in v1's connector runtime's
// mobile until v1 is cut over, and only while its //go:build line needs the recorder tag, so no release build holds a
// tap. The rule runs over v3 (rules.Analyzers) and v1 (rules.V1) alike.
//
// A file excluded from the build being checked (another tag, another GOOS) is read as syntax, so one run covers every
// build; the type-checked files are matched by object, which a local name cannot fool.
package tap

import (
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

const (
	// Connector is the package that declares the hook.
	Connector = "go.mau.fi/mautrix-whatsapp/pkg/connector"
	// Hook is the hook's name.
	Hook = "NewMC"
	// TapFile is the file, in one of TapPackages, that alone may set the hook.
	TapFile = "recorder_tap.go"
	// Tag is the build tag the tap's file must need.
	Tag = scope.RecorderTag
)

// options are lint.yml's settings for the rule: the packages of ours whose TapFile may set the hook, and v1's, by import
// path, since v1's runtime lies outside the v3 tree until its cutover.
type options struct {
	Packages []scope.Package `yaml:"packages"`
	V1       []string        `yaml:"v1"`
}

var settings = scope.ReadSettings[options](scope.Lint.Analyzers, "tap")

// TapPackages are the packages whose TapFile may set the hook (settings).
var TapPackages = func() []string {
	var packages []string
	for _, p := range settings.Packages {
		packages = append(packages, string(p))
	}
	return append(packages, settings.V1...)
}()

// Analyzer reports an assignment to connector.NewMC, or its address taken, outside the recorder's tap.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "tap",
	Doc:  "reports setting connector.NewMC outside recorder_tap.go under the recorder build tag",
	Run:  run,
})

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		checkHookWrites(pass, file, pass.Fset.File(file.Pos()).Name(), true)
	}
	ignored, err := scope.ParseTagIgnored(pass, parser.ParseComments|parser.SkipObjectResolution)
	if err != nil {
		return nil, err
	}
	for _, file := range ignored {
		checkHookWrites(pass, file, pass.Fset.File(file.Pos()).Name(), false)
	}
	return nil, nil
}

// checkHookWrites reports file's writes to the hook. typed says whether pass.TypesInfo covers file.
func checkHookWrites(pass *analysis.Pass, file *ast.File, name string, typed bool) {
	local, dot := names.FindBinding(file, Connector)
	if local == "" && !dot {
		return
	}
	isHook := func(expr ast.Expr) bool {
		expr = ast.Unparen(expr)
		var id *ast.Ident
		switch expr := expr.(type) {
		case *ast.SelectorExpr:
			if x, ok := expr.X.(*ast.Ident); !ok || (!typed && x.Name != local) {
				return false
			}
			id = expr.Sel
		case *ast.Ident:
			if !typed && !dot {
				return false
			}
			id = expr
		default:
			return false
		}
		if typed {
			v, ok := pass.TypesInfo.Uses[id].(*types.Var)
			return ok && names.FormatFull(v) == Connector+"."+Hook
		}
		return id.Name == Hook
	}
	allowed := slices.Contains(TapPackages, pass.Pkg.Path()) && filepath.Base(name) == TapFile
	needsTag := allowed && scope.RequiresTag(file, Tag)
	report := func(at ast.Expr) {
		switch {
		case !allowed:
			pass.Reportf(at.Pos(), "sets connector.NewMC, which sees every raw event: only %s in %s may, under the %s build tag",
				TapFile, strings.Join(TapPackages, " or "), Tag)
		case !needsTag:
			pass.Reportf(at.Pos(), "sets connector.NewMC in a file whose //go:build line does not need the %s tag: "+
				"release builds would hold the tap", Tag)
		}
	}
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.AssignStmt:
			for _, lhs := range node.Lhs {
				if isHook(lhs) {
					report(lhs)
				}
			}
		case *ast.IncDecStmt:
			if isHook(node.X) {
				report(node.X)
			}
		case *ast.UnaryExpr:
			if node.Op == token.AND && isHook(node.X) {
				report(node.X)
			}
		}
		return true
	})
}
