// Package newmc reports setting mautrix-whatsapp's connector.NewMC anywhere but the recorder's tap. NewMC is the hook
// that hands every whatsmeow event, raw, to whoever sets it, before the connector changes it. Only v1's connector
// runtime's mobile/recorder_tap.go may set it, and only while its //go:build line needs the recorder tag, so no release
// build holds a tap.
//
// A file excluded from the build being checked (another tag, another GOOS) is read as syntax, so one run covers every
// build; the type-checked files are matched by object, which a local name cannot fool.
package newmc

import (
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"path"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"

	"telephone.computer/tools/internal/scope"
)

const (
	// Connector is the package that declares the hook.
	Connector = "go.mau.fi/mautrix-whatsapp/pkg/connector"
	// Hook is the hook's name.
	Hook = "NewMC"
	// TapPackage and TapFile are the one place that may set the hook.
	TapPackage = "telephone.computer/connector-runtime/mobile"
	TapFile    = "recorder_tap.go"
	// Tag is the build tag the tap's file must need.
	Tag = scope.RecorderTag
)

// Analyzer reports an assignment to connector.NewMC, or its address taken, outside the recorder's tap.
var Analyzer = &analysis.Analyzer{
	Name: "newmc",
	Doc:  "reports setting connector.NewMC outside recorder_tap.go under the recorder build tag",
	Run:  run,
}

func run(pass *analysis.Pass) (any, error) {
	for _, file := range pass.Files {
		check(pass, file, pass.Fset.File(file.Pos()).Name(), true)
	}
	for _, name := range pass.IgnoredFiles {
		if !strings.HasSuffix(name, ".go") {
			continue
		}
		src, err := pass.ReadFile(name)
		if err != nil {
			return nil, err
		}
		file, err := parser.ParseFile(pass.Fset, name, src, parser.ParseComments|parser.SkipObjectResolution)
		if err != nil {
			return nil, err
		}
		check(pass, file, name, false)
	}
	return nil, nil
}

// check reports file's writes to the hook. typed says whether pass.TypesInfo covers file.
func check(pass *analysis.Pass, file *ast.File, name string, typed bool) {
	local, dot := binding(file)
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
			return ok && v.Pkg() != nil && v.Pkg().Path() == Connector && v.Name() == Hook && v.Parent() == v.Pkg().Scope()
		}
		return id.Name == Hook
	}
	allowed := pass.Pkg.Path() == TapPackage && filepath.Base(name) == TapFile
	needsTag := allowed && scope.RequiresTag(file, Tag)
	report := func(at ast.Expr) {
		switch {
		case !allowed:
			pass.Reportf(at.Pos(), "sets connector.NewMC, which sees every raw event: only %s in %s may, under the %s build tag",
				TapFile, TapPackage, Tag)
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

// binding returns the name file gives the connector package, or dot when it imports it with a dot.
func binding(file *ast.File) (local string, dot bool) {
	for _, spec := range file.Imports {
		if p, err := strconv.Unquote(spec.Path.Value); err != nil || p != Connector {
			continue
		}
		switch {
		case spec.Name == nil:
			return path.Base(Connector), false
		case spec.Name.Name == ".":
			return "", true
		case spec.Name.Name != "_":
			return spec.Name.Name, false
		}
	}
	return "", false
}
