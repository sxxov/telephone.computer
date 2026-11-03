// Package reimpl counts second implementations of what the shared module owns, in core/ and server/ (the security
// engineer's list from the shared module's review): hashing with crypto/sha256 outside a signature check, chat or
// window keys, versioned digest domains, the search tokenizer, the shared bounds, and redaction.
package reimpl

import (
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"regexp"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports each sign of a re-implementation of shared/ in core/ and server/.
var Analyzer = &analysis.Analyzer{
	Name: "reimpl",
	Doc:  "counts re-implementations of shared/ (keys, digests, tokenizer, bounds, redaction) in core/ and server/",
	Run:  run,
}

// Bounds are shared's exported integer constants, by name; a test keeps the list equal to shared's.
var Bounds = []string{"ContextMessages", "MediaBytesMax", "MessagesMax", "ParticipantsMax", "QueryMaxLength", "TokensMax"}

// MediaBytes is the 16 MiB media bound, however it is spelled.
const MediaBytes = 16 << 20

const (
	digestSum = scope.Root + "/shared/digest.Sum"
	redacted  = "[redacted]"
)

var (
	keyNames  = regexp.MustCompile(`(?i)(chat_?key|canonical_?chat|window_?key)`)
	domain    = regexp.MustCompile(`\.v[0-9]+$`)
	signature = []string{"crypto/hmac", "crypto/ed25519", "crypto/ecdsa", "crypto/rsa"}
)

func run(pass *analysis.Pass) (any, error) {
	if !scope.Under(pass.Pkg.Path(), scope.Root+"/core", scope.Root+"/server") {
		return nil, nil
	}
	domains := digestDomains(pass)
	for _, file := range pass.Files {
		if ast.IsGenerated(file) {
			continue
		}
		checkImports(pass, file)
		for _, decl := range file.Decls {
			checkDecl(pass, decl)
		}
		ast.Inspect(file, func(node ast.Node) bool { return checkNode(pass, node, domains) })
	}
	return nil, nil
}

// checkImports reports crypto/sha256 in a file that imports no signature package.
func checkImports(pass *analysis.Pass, file *ast.File) {
	var sha *ast.ImportSpec
	signs := false
	for _, spec := range file.Imports {
		path, _ := strconv.Unquote(spec.Path.Value)
		if path == "crypto/sha256" {
			sha = spec
		}
		for _, s := range signature {
			signs = signs || path == s
		}
	}
	if sha != nil && !signs {
		pass.Reportf(sha.Pos(), "hashes with crypto/sha256 outside a signature check: use shared/digest")
	}
}

func checkDecl(pass *analysis.Pass, decl ast.Decl) {
	switch decl := decl.(type) {
	case *ast.FuncDecl:
		if keyNames.MatchString(decl.Name.Name) {
			pass.Reportf(decl.Name.Pos(), "%s builds a chat or window key: use shared/chatkey or shared/window", decl.Name.Name)
		}
		if decl.Recv != nil && decl.Body != nil && returnsRedacted(pass, decl.Body) {
			pass.Reportf(decl.Name.Pos(), "%s redacts by hand: wrap the value in shared/sensitive", decl.Name.Name)
		}
	case *ast.GenDecl:
		if decl.Tok != token.CONST {
			return
		}
		for _, spec := range decl.Specs {
			for _, name := range spec.(*ast.ValueSpec).Names {
				for _, bound := range Bounds {
					if name.Name == bound {
						pass.Reportf(name.Pos(), "declares %s again: use the shared bound", bound)
					}
				}
			}
		}
	}
}

func checkNode(pass *analysis.Pass, node ast.Node, domains map[ast.Expr]bool) bool {
	switch node := node.(type) {
	case *ast.ImportSpec, *ast.Field:
		return false // import paths and struct tags are not values
	case *ast.BinaryExpr:
		if tv := pass.TypesInfo.Types[node]; tv.Value != nil && constant.Compare(tv.Value, token.EQL, constant.MakeInt64(MediaBytes)) {
			pass.Reportf(node.Pos(), "spells out the 16 MiB media bound: use window.MediaBytesMax")
			return false
		}
	case *ast.SelectorExpr:
		if obj, ok := pass.TypesInfo.Uses[node.Sel].(*types.Var); ok && obj.Pkg() != nil &&
			obj.Pkg().Path() == "unicode" && obj.Name() == "Han" {
			pass.Reportf(node.Pos(), "segments Chinese text by hand: use shared/searchtext")
		}
	case *ast.BasicLit:
		if node.Kind != token.STRING {
			return true
		}
		value, err := strconv.Unquote(node.Value)
		switch {
		case err != nil:
		case strings.Contains(value, "unicode61") || strings.Contains(value, "tokenize="):
			pass.Reportf(node.Pos(), "configures an FTS tokenizer by hand: use searchtext.Tokenizer")
		case domain.MatchString(value) && !domains[node]:
			pass.Reportf(node.Pos(), "a versioned digest domain outside digest.Sum: hash through shared/")
		}
	}
	return true
}

// digestDomains returns the string literals passed to digest.Sum as its domain, directly or through a constant.
func digestDomains(pass *analysis.Pass) map[ast.Expr]bool {
	passed := map[types.Object]bool{}
	domains := map[ast.Expr]bool{}
	for _, file := range pass.Files {
		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok || len(call.Args) == 0 {
				return true
			}
			if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); !ok || fn.FullName() != digestSum {
				return true
			}
			switch arg := ast.Unparen(call.Args[0]).(type) {
			case *ast.BasicLit:
				domains[arg] = true
			case *ast.Ident:
				passed[pass.TypesInfo.Uses[arg]] = true
			}
			return true
		})
	}
	for ident, obj := range pass.TypesInfo.Defs {
		if !passed[obj] || obj == nil {
			continue
		}
		if spec, ok := declaring(pass, ident); ok {
			for i, name := range spec.Names {
				if name == ident && i < len(spec.Values) {
					domains[ast.Unparen(spec.Values[i])] = true
				}
			}
		}
	}
	return domains
}

func declaring(pass *analysis.Pass, ident *ast.Ident) (*ast.ValueSpec, bool) {
	for _, file := range pass.Files {
		if ident.Pos() < file.FileStart || ident.Pos() > file.FileEnd {
			continue
		}
		var found *ast.ValueSpec
		ast.Inspect(file, func(node ast.Node) bool {
			if spec, ok := node.(*ast.ValueSpec); ok && spec.Pos() <= ident.Pos() && ident.Pos() < spec.End() {
				found = spec
			}
			return found == nil
		})
		return found, found != nil
	}
	return nil, false
}

// returnsRedacted reports whether a method body returns the constant "[redacted]".
func returnsRedacted(pass *analysis.Pass, body *ast.BlockStmt) bool {
	found := false
	ast.Inspect(body, func(node ast.Node) bool {
		if ret, ok := node.(*ast.ReturnStmt); ok {
			for _, result := range ret.Results {
				tv := pass.TypesInfo.Types[result]
				found = found || tv.Value != nil && tv.Value.Kind() == constant.String && constant.StringVal(tv.Value) == redacted
			}
		}
		return !found
	})
	return found
}
