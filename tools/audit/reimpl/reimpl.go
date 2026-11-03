// Package reimpl counts second implementations of what the shared module owns (the security engineer's list from the
// shared module's review), in core/, server/ and shared/: hashing with crypto/sha256 outside a signature check, chat
// or window keys, versioned digest domains and digest.Sum domains that are not shared/digest's constants, the search
// tokenizer, the shared bounds, and redaction. Each rule exempts only the package that owns what it guards (RFC 8.4),
// so an owner is never counted for being itself and a sibling in shared/ is counted like the core.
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

	"telephone.computer/tools/analyzers/sensitive"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports each sign of a re-implementation of shared/ outside the package that owns it.
var Analyzer = &analysis.Analyzer{
	Name: "reimpl",
	Doc:  "counts re-implementations of shared/ (keys, digests, tokenizer, bounds, redaction) outside their owners",
	Run:  run,
}

// The owners, one package each (RFC 8.4); shared/sensitive's is sensitive.Package, which its analyzer declares.
const (
	chatkeyPkg    = scope.Root + "/shared/chatkey"
	digestPkg     = scope.Root + "/shared/digest"
	searchtextPkg = scope.Root + "/shared/searchtext"
	windowPkg     = scope.Root + "/shared/window"
)

// Bounds are shared's exported integer constants, by name, each with the package that declares it; a test keeps the
// map equal to shared's.
var Bounds = map[string]string{
	"ContextMessages": windowPkg,
	"MediaBytesMax":   windowPkg,
	"MessagesMax":     windowPkg,
	"ParticipantsMax": windowPkg,
	"QueryMaxLength":  searchtextPkg,
	"TokensMax":       windowPkg,
}

// MediaBytes is the 16 MiB media bound, however it is spelled.
const MediaBytes = 16 << 20

const (
	digestSum = digestPkg + ".Sum"
	redacted  = "[redacted]"
)

// keys are the identities a function's name says it builds, each with its owner.
var keys = []struct {
	name  *regexp.Regexp
	owner string
}{
	{regexp.MustCompile(`(?i)chat_?key|canonical_?chat`), chatkeyPkg},
	{regexp.MustCompile(`(?i)window_?key`), windowPkg},
}

var (
	domain    = regexp.MustCompile(`\.v[0-9]+$`)
	signature = []string{"crypto/hmac", "crypto/ed25519", "crypto/ecdsa", "crypto/rsa"}
)

func run(pass *analysis.Pass) (any, error) {
	if !scope.Product(pass) {
		return nil, nil
	}
	judged := map[ast.Node]bool{}
	for _, file := range pass.Files {
		if ast.IsGenerated(file) {
			continue
		}
		checkImports(pass, file)
		for _, decl := range file.Decls {
			checkDecl(pass, decl)
		}
		ast.Inspect(file, func(node ast.Node) bool { return checkNode(pass, node, judged) })
	}
	return nil, nil
}

// short is an owner as messages name it, such as shared/window.
func short(owner string) string { return strings.TrimPrefix(owner, scope.Root+"/") }

// checkSum reports a digest.Sum domain that is not a Domain constant of shared/digest, and digest.Sum taken as a
// value, which could be called with any domain. It marks the nodes it judged, so the versioned-literal rule does not
// count a literal domain twice.
func checkSum(pass *analysis.Pass, node ast.Node, judged map[ast.Node]bool) {
	if scope.Under(pass.Pkg.Path(), digestPkg) {
		return
	}
	switch node := node.(type) {
	case *ast.CallExpr:
		fn := named(node.Fun)
		if fn == nil || !isSum(pass, fn) || len(node.Args) == 0 {
			return
		}
		arg := ast.Unparen(node.Args[0])
		judged[fn], judged[arg] = true, true
		if !declaredDomain(pass, arg) {
			pass.Reportf(arg.Pos(), "passes digest.Sum a domain not declared in shared/digest: declare it there, once")
		}
	case *ast.Ident:
		if !judged[node] && isSum(pass, node) {
			pass.Reportf(node.Pos(), "takes digest.Sum as a value: call it with a shared/digest Domain constant")
		}
	}
}

// named is the identifier an expression names, through parentheses and a package qualifier, or nil.
func named(expr ast.Expr) *ast.Ident {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.Ident:
		return expr
	case *ast.SelectorExpr:
		return expr.Sel
	}
	return nil
}

func isSum(pass *analysis.Pass, ident *ast.Ident) bool {
	fn, ok := pass.TypesInfo.Uses[ident].(*types.Func)
	return ok && fn.FullName() == digestSum
}

// declaredDomain reports whether expr names one of shared/digest's Domain constants.
func declaredDomain(pass *analysis.Pass, expr ast.Expr) bool {
	ident := named(expr)
	if ident == nil {
		return false
	}
	c, ok := pass.TypesInfo.Uses[ident].(*types.Const)
	if !ok || c.Pkg() == nil || c.Pkg().Path() != digestPkg {
		return false
	}
	typ, ok := c.Type().(*types.Named)
	return ok && typ.Obj().Pkg() == c.Pkg() && typ.Obj().Name() == "Domain"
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
	if sha != nil && !signs && !scope.Under(pass.Pkg.Path(), digestPkg) {
		pass.Reportf(sha.Pos(), "hashes with crypto/sha256 outside a signature check: use shared/digest")
	}
}

func checkDecl(pass *analysis.Pass, decl ast.Decl) {
	switch decl := decl.(type) {
	case *ast.FuncDecl:
		for _, key := range keys {
			if key.name.MatchString(decl.Name.Name) && !scope.Under(pass.Pkg.Path(), key.owner) {
				pass.Reportf(decl.Name.Pos(), "%s builds a key that %s owns: use it", decl.Name.Name, short(key.owner))
			}
		}
		if decl.Recv != nil && decl.Body != nil && !scope.Under(pass.Pkg.Path(), sensitive.Package) &&
			returnsRedacted(pass, decl.Body) {
			pass.Reportf(decl.Name.Pos(), "%s redacts by hand: wrap the value in shared/sensitive", decl.Name.Name)
		}
	case *ast.GenDecl:
		if decl.Tok != token.CONST {
			return
		}
		for _, spec := range decl.Specs {
			for _, name := range spec.(*ast.ValueSpec).Names {
				if owner, ok := Bounds[name.Name]; ok && !scope.Under(pass.Pkg.Path(), owner) {
					pass.Reportf(name.Pos(), "declares %s again: use %s's", name.Name, short(owner))
				}
			}
		}
	}
}

func checkNode(pass *analysis.Pass, node ast.Node, judged map[ast.Node]bool) bool {
	checkSum(pass, node, judged)
	switch node := node.(type) {
	case *ast.ImportSpec, *ast.Field:
		return false // import paths and struct tags are not values
	case *ast.BinaryExpr:
		tv := pass.TypesInfo.Types[node]
		if tv.Value != nil && tv.Value.Kind() == constant.Int &&
			constant.Compare(tv.Value, token.EQL, constant.MakeInt64(MediaBytes)) &&
			!scope.Under(pass.Pkg.Path(), Bounds["MediaBytesMax"]) {
			pass.Reportf(node.Pos(), "spells out the 16 MiB media bound: use window.MediaBytesMax")
			return false
		}
	case *ast.SelectorExpr:
		if obj, ok := pass.TypesInfo.Uses[node.Sel].(*types.Var); ok && obj.Pkg() != nil &&
			obj.Pkg().Path() == "unicode" && obj.Name() == "Han" && !scope.Under(pass.Pkg.Path(), searchtextPkg) {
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
			if !scope.Under(pass.Pkg.Path(), searchtextPkg) {
				pass.Reportf(node.Pos(), "configures an FTS tokenizer by hand: use searchtext.Tokenizer")
			}
		case domain.MatchString(value) && !judged[node] && !scope.Under(pass.Pkg.Path(), digestPkg):
			pass.Reportf(node.Pos(), "a versioned digest domain outside shared/digest: declare it there and hash with digest.Sum")
		}
	}
	return true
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
