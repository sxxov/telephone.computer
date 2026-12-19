// Package reimpl counts second implementations of what the shared module owns (the security engineer's list from the
// shared module's review), in core/, server/ and shared/: hashing with crypto/sha256 outside a signature check, chat
// or window keys, versioned digest domains and digest.Sum domains that are not shared/digest's constants, the search
// tokenizer, the shared bounds, and redaction. Each rule exempts only the package that owns what it guards (RFC 8.4),
// so an owner is never counted for being itself and a sibling in shared/ is counted like the core. It also counts
// digest.StoredValue named anywhere but the tests of the one package that writes upgrade fixtures' goldens.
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

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports each sign of a re-implementation of shared/ outside the package that owns it.
var Analyzer = scope.ConfineMetric(&analysis.Analyzer{
	Name: "reimpl",
	Doc:  "counts re-implementations of shared/ (keys, digests, tokenizer, bounds, redaction) outside their owners",
	Run:  run,
})

// ownership is lint.yml's settings for the metric: the owners, one package each (RFC 8.4), the harness whose probe
// stands up an index over the tokenizer, for the tokenizer's own tests, and the package whose tests may name
// digest.StoredValue. shared/sensitive's is scope.Sensitive.
type ownership struct {
	Canon       scope.Package `yaml:"canon"`
	Digest      scope.Package `yaml:"digest"`
	Tokenizer   scope.Package `yaml:"tokenizer"`
	Rebuild     scope.Package `yaml:"rebuild"`
	Window      scope.Package `yaml:"window"`
	Templates   scope.Package `yaml:"templates"`
	StoredValue scope.Package `yaml:"stored-value"`
}

var owners = scope.ReadSettings[ownership](scope.Lint.Audit, "reimpl")

// The owners' import paths, as the metric compares them.
var (
	canonPkg       = string(owners.Canon)
	digestPkg      = string(owners.Digest)
	tokenizerPkg   = string(owners.Tokenizer)
	rebuildPkg     = string(owners.Rebuild)
	windowPkg      = string(owners.Window)
	templatesPkg   = string(owners.Templates)
	storedValuePkg = string(owners.StoredValue)
)

// storedValue is the name of shared/digest's domain for a value a phone stored. An unkeyed digest of a short value is
// reversed by guessing, so it may sit only in an upgrade fixture's goldens, beside the stamped databases holding the
// values, and never at run time (proposal 0057).
const storedValue = "StoredValue"

// Bounds are shared's exported integer constants, by name, each with the package that declares it; a test keeps the
// map equal to shared's.
var Bounds = map[string]string{
	"Batch":           rebuildPkg,
	"ContextMessages": windowPkg,
	"MediaBytesMax":   windowPkg,
	"Pause":           rebuildPkg,
	"QueryMaxLength":  tokenizerPkg,
	"TokensMax":       windowPkg,
	"WaitMax":         windowPkg,
}

// MediaBytes is the media bound, which the audit finds however a reimplementation spells it.
const MediaBytes = 16 << 20

var digestSum = digestPkg + ".Sum"

const redacted = "[redacted]"

// keys are the identities a function's name says it builds, each with its owner.
var keys = []struct {
	name  *regexp.Regexp
	owner string
}{
	{regexp.MustCompile(`(?i)chat_?key|canonical_?chat`), canonPkg},
	{regexp.MustCompile(`(?i)window_?key`), windowPkg},
}

var (
	domainPattern = regexp.MustCompile(`\.v[0-9]+$`)
	signature     = []string{"crypto/hmac", "crypto/ed25519", "crypto/ecdsa", "crypto/rsa"}
)

func run(pass *analysis.Pass) (any, error) {
	judged := map[ast.Node]bool{}
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) {
			continue
		}
		checkImports(pass, file)
		for _, decl := range file.Decls {
			checkDecl(pass, decl)
		}
		test := scope.IsTestFile(pass, file)
		ast.Inspect(file, func(node ast.Node) bool { return checkNode(pass, node, judged, test) })
	}
	return nil, nil
}

// checkSum reports a digest.Sum domain that is not a Domain constant of shared/digest, digest.Sum taken as a value,
// which could be called with any domain, and digest.StoredValue named outside the tests of the package lint.yml's
// stored-value names, test telling whether node's file is a test. It marks the nodes it judged, so the
// versioned-literal rule does not count a literal domain twice.
func checkSum(pass *analysis.Pass, node ast.Node, judged map[ast.Node]bool, test bool) {
	if scope.IsUnder(pass.Pkg.Path(), digestPkg) {
		return
	}
	if ident, ok := node.(*ast.Ident); ok && isStoredValue(pass, ident) &&
		(!test || !scope.IsUnder(pass.Pkg.Path(), storedValuePkg)) {
		pass.Reportf(ident.Pos(), "names digest.StoredValue outside %s's tests: a stored value's digest may sit "+
			"only in an upgrade fixture's goldens, beside the stamped databases holding the values (proposal 0057)",
			scope.ShortenPath(storedValuePkg))
	}
	switch node := node.(type) {
	case *ast.CallExpr:
		fn := names.FindIdent(node.Fun)
		if fn == nil || !isSum(pass, fn) || len(node.Args) == 0 {
			return
		}
		arg := ast.Unparen(node.Args[0])
		judged[fn], judged[arg] = true, true
		if !isDeclaredDomain(pass, arg) {
			pass.Reportf(arg.Pos(), "passes digest.Sum a domain not declared in shared/digest: declare it there, once")
		}
	case *ast.Ident:
		if !judged[node] && isSum(pass, node) {
			pass.Reportf(node.Pos(), "takes digest.Sum as a value: call it with a shared/digest Domain constant")
		}
	}
}

func isSum(pass *analysis.Pass, ident *ast.Ident) bool {
	fn, ok := pass.TypesInfo.Uses[ident].(*types.Func)
	return ok && fn.FullName() == digestSum
}

// isStoredValue reports whether ident names shared/digest's StoredValue, qualified or dot-imported.
func isStoredValue(pass *analysis.Pass, ident *ast.Ident) bool {
	c, ok := pass.TypesInfo.Uses[ident].(*types.Const)
	return ok && c.Pkg() != nil && c.Pkg().Path() == digestPkg && c.Name() == storedValue
}

// isDeclaredDomain reports whether expr names one of shared/digest's Domain constants.
func isDeclaredDomain(pass *analysis.Pass, expr ast.Expr) bool {
	ident := names.FindIdent(expr)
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
	if sha != nil && !signs && !scope.IsUnder(pass.Pkg.Path(), digestPkg) {
		pass.Reportf(sha.Pos(), "hashes with crypto/sha256 outside a signature check: use shared/digest")
	}
}

func checkDecl(pass *analysis.Pass, decl ast.Decl) {
	switch decl := decl.(type) {
	case *ast.FuncDecl:
		for _, key := range keys {
			if key.name.MatchString(decl.Name.Name) && !scope.IsUnder(pass.Pkg.Path(), key.owner) {
				pass.Reportf(decl.Name.Pos(), "%s builds a key that %s owns: use it", decl.Name.Name, scope.ShortenPath(key.owner))
			}
		}
		if decl.Recv != nil && decl.Body != nil && !scope.IsUnder(pass.Pkg.Path(), scope.Sensitive) &&
			returnsRedacted(pass, decl.Body) {
			pass.Reportf(decl.Name.Pos(), "%s redacts by hand: wrap the value in shared/sensitive", decl.Name.Name)
		}
	case *ast.GenDecl:
		if decl.Tok != token.CONST {
			return
		}
		for _, spec := range decl.Specs {
			for _, name := range spec.(*ast.ValueSpec).Names {
				if owner, ok := Bounds[name.Name]; ok && !scope.IsUnder(pass.Pkg.Path(), owner) {
					pass.Reportf(name.Pos(), "declares %s again: use %s's", name.Name, scope.ShortenPath(owner))
				}
			}
		}
	}
}

func checkNode(pass *analysis.Pass, node ast.Node, judged map[ast.Node]bool, test bool) bool {
	checkSum(pass, node, judged, test)
	switch node := node.(type) {
	case *ast.ImportSpec, *ast.Field:
		return false // import paths and struct tags are not values
	case *ast.BinaryExpr:
		tv := pass.TypesInfo.Types[node]
		if tv.Value != nil && tv.Value.Kind() == constant.Int &&
			constant.Compare(tv.Value, token.EQL, constant.MakeInt64(MediaBytes)) &&
			!scope.IsUnder(pass.Pkg.Path(), Bounds["MediaBytesMax"]) {
			pass.Reportf(node.Pos(), "spells out the 16 MiB media bound: use window.MediaBytesMax")
			return false
		}
	case *ast.SelectorExpr:
		if obj, ok := pass.TypesInfo.Uses[node.Sel].(*types.Var); ok && obj.Pkg() != nil &&
			obj.Pkg().Path() == "unicode" && obj.Name() == "Han" && !scope.IsUnder(pass.Pkg.Path(), tokenizerPkg) {
			pass.Reportf(node.Pos(), "segments Chinese text by hand: use shared/tokenizer")
		}
	case *ast.BasicLit:
		if node.Kind != token.STRING {
			return true
		}
		value, err := strconv.Unquote(node.Value)
		switch {
		case err != nil:
		case strings.Contains(value, "unicode61") || strings.Contains(value, "tokenize="):
			if !scope.IsUnder(pass.Pkg.Path(), tokenizerPkg, templatesPkg) {
				pass.Reportf(node.Pos(), "configures an FTS tokenizer by hand: use tokenizer.Tokenizer")
			}
		case domainPattern.MatchString(value) && !judged[node] && !scope.IsUnder(pass.Pkg.Path(), digestPkg):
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
