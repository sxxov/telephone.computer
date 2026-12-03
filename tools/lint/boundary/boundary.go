// Package boundary reports validation outside the boundary packages. Input is validated once, where it enters,
// and typed values are trusted after that; a second check elsewhere means the first one cannot be trusted. The
// environment enters the same way: server/config reads the server's once, at boot, and a main package may read its
// own; everything else takes its values from the configuration they pass in.
//
// No product code names a constant path that leads into /proc, where it reads what the rules keep it from with no
// function they list: /proc/self/environ is the environment, past the one read server/config makes; /proc/self/mem is
// any Go memory, a shared/sensitive value's hidden content included; and another process's entries are its secrets.
// /dev/fd and /dev/core lead there too, and so do /dev/stdin, /dev/stdout and /dev/stderr, whose last two are also the
// device's log in the core (tools/lint/stdio). A need comes by proposal; a path built at run time is a matter
// for review.
//
// Nor does product code, a main package's included, make an http.Client without a Transport: one sends through
// net/http's default transport, which takes its proxy from the environment, so a request body could go wherever
// HTTP_PROXY names. Every client carries shared/direct's.
//
// A message's markup enters once too: markup.Sanitize is the one place a network's formatted_body is read,
// and a row's markup column takes only the markup.HTML it returns. HTML.Scan is exported for database/sql alone, which
// reads a row's markup back for sqlc's code; anywhere else it makes markup Sanitize never saw (checkMarkup). Outside
// generated code, tests included, no code selects it, called or as a value; no value whose methods include it, a
// *markup.HTML, goes to an interface or a type parameter, as row.Scan(&h) gives database/sql one that calls it as a
// sql.Scanner; and no such type is a type argument. It knows Scan by its object in the markup package the code
// reaches, and fails when the code reaches markup and finds no HTML.Scan there, which would leave it refusing nothing.
// Reflection that reaches a struct's markup field and takes its address is a matter for review.
package boundary

import (
	"go/ast"
	"go/constant"
	"go/types"
	"path"
	"slices"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, in product code, protovalidate outside the boundaries; JSON decoding into a type of ours outside
// the boundaries and the test harness, which decodes its own fixture files where they enter; reading the environment
// outside server/config and main packages, TMPDIR through a temporary file or folder made without a folder outside the
// harness too, whose files outlive a test; and anywhere, an http.Client made without a Transport, a constant path
// that leads into /proc, and outside generated code, markup made through HTML.Scan rather than markup.Sanitize.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "boundary",
	Doc: "reports protovalidate outside the boundaries, JSON decoding into product types outside them and the " +
		"harness, reading the environment outside server/config and main packages, an http.Client without a " +
		"Transport, constant paths into /proc, and markup.HTML's Scan reached outside generated code",
	Run: run,
})

// decoders maps each JSON decoding function to the index of its destination argument.
var decoders = map[string]int{
	"encoding/json.Unmarshal":                                                     1,
	"(*encoding/json.Decoder).Decode":                                             0,
	"google.golang.org/protobuf/encoding/protojson.Unmarshal":                     1,
	"(google.golang.org/protobuf/encoding/protojson.UnmarshalOptions).Unmarshal":  1,
	"(*google.golang.org/protobuf/encoding/protojson.UnmarshalOptions).Unmarshal": 1,
}

// environment are the functions and variables that read the process's environment, used in any way: os's, the
// folders os takes from it (HOME, XDG_CACHE_HOME, XDG_CONFIG_HOME and TMPDIR among them), the syscall and
// golang.org/x/sys/unix ones that os's call, and net/http's proxy from the environment (HTTP_PROXY, HTTPS_PROXY,
// NO_PROXY) with the default transport and client that use it and the package-level requests that send through them.
// A client is built with an explicit Transport instead, shared/direct's.
var environment = map[string]bool{
	"os.Getenv": true, "os.LookupEnv": true, "os.Environ": true, "os.ExpandEnv": true,
	"os.UserHomeDir": true, "os.UserCacheDir": true, "os.UserConfigDir": true, "os.TempDir": true,
	"syscall.Getenv": true, "syscall.Environ": true,
	"golang.org/x/sys/unix.Getenv": true, "golang.org/x/sys/unix.Environ": true,
	"net/http.ProxyFromEnvironment": true, "net/http.DefaultTransport": true, "net/http.DefaultClient": true,
	"net/http.Get": true, "net/http.Head": true, "net/http.Post": true, "net/http.PostForm": true,
}

// A cloner is, for a value of environment's, the one package that may name it, to copy it without what reads the
// environment.
type cloner struct {
	Value   string        `yaml:"value"`
	Package scope.Package `yaml:"package"`
}

// options are lint.yml's settings for the rule.
type options struct {
	Cloners []cloner `yaml:"cloners"`
	// Markup is the package whose HTML.Scan database/sql calls to read a row's markup back.
	Markup scope.Package `yaml:"markup"`
}

var settings = scope.ReadSettings[options](scope.Lint.Analyzers, "boundary")

// findCloner returns the package that may name the value name, or "" for none.
func findCloner(name string) scope.Package {
	for _, c := range settings.Cloners {
		if c.Value == name {
			return c.Package
		}
	}
	return ""
}

func run(pass *analysis.Pass) (any, error) {
	boundary := scope.IsUnder(pass.Pkg.Path(), scope.Boundaries...)
	decodes := boundary || scope.IsUnder(pass.Pkg.Path(), scope.Harness...)
	main := strings.TrimSuffix(pass.Pkg.Name(), "_test") == "main"
	readsEnvironment := scope.IsUnder(pass.Pkg.Path(), scope.Config) || main
	readsTemporary := readsEnvironment || scope.IsUnder(pass.Pkg.Path(), scope.Harness...)
	scan, err := reach.FindMethod(pass.Pkg, string(settings.Markup), "HTML", "Scan")
	if err != nil {
		return nil, err
	}
	for _, file := range pass.Files {
		given := map[*ast.Ident]bool{} // the temporary functions called with a folder
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.Ident:
				obj := pass.TypesInfo.Uses[node]
				if !boundary && obj != nil && obj.Pkg() != nil && scope.IsUnder(obj.Pkg().Path(), scope.Validators...) {
					pass.Reportf(node.Pos(), "protovalidate runs once, at the boundary: trust the typed message here")
				}
				name := names.FormatFull(obj)
				if !readsEnvironment && environment[name] && string(findCloner(name)) != pass.Pkg.Path() {
					pass.Reportf(node.Pos(), "%s reads the environment, which only server/config and a main package "+
						"read: take the value from the configuration they pass in", name)
				}
				fn, ok := obj.(*types.Func)
				if ok && !readsTemporary && temporary[fn.FullName()] && !given[node] {
					pass.Reportf(node.Pos(), "%s without a folder reads TMPDIR, the environment, which only "+
						"server/config, a main package and the harness read: pass the folder in", fn.FullName())
				}
			case *ast.CallExpr:
				if !decodes {
					checkDecode(pass, node)
				}
				markGiven(pass, node, given)
			}
			checkClient(pass, node)
			return true
		})
		checkProc(pass, file)
		if scan != nil {
			checkMarkup(pass, file, scan)
		}
	}
	return nil, nil
}

const markupMessage = "markup enters through markup.Sanitize, the sanitizer, and only sqlc's code under gen/ reads a row's back"

// checkMarkup reports, in file unless it is generated, each place code can call scan, HTML.Scan (reach.ListUses): a
// selection, called or as a value; a value whose methods include it converted to an interface or a type parameter,
// such as &h given to database/sql's Rows.Scan; and a type argument whose methods include it, which no value shows.
func checkMarkup(pass *analysis.Pass, file *ast.File, scan *types.Func) {
	if scope.IsGeneratedFile(pass, file) {
		return
	}
	formatType := func(t types.Type) string { return types.TypeString(t, types.RelativeTo(pass.Pkg)) }
	for use := range reach.ListUses(pass.TypesInfo, file, scan) {
		switch use.Kind {
		case reach.Selected:
			pass.Reportf(use.At.Pos(), "HTML.Scan makes markup that markup.Sanitize never saw: %s", markupMessage)
		case reach.Instantiated:
			pass.Reportf(use.At.Pos(), "instantiates %s with %s, whose methods or its pointer's include HTML.Scan, which "+
				"its code could call: %s", use.At, formatType(use.Type), markupMessage)
		case reach.Converted:
			pass.Reportf(use.At.Pos(), "converts %s, whose methods include HTML.Scan, to %s, through which database/sql "+
				"or a type assertion calls it: %s", formatType(use.Type), formatType(use.To), markupMessage)
		}
	}
}

// client is net/http's client type, and transport the field it sends through.
const client, transport = "net/http.Client", "Transport"

// checkClient reports an http.Client node makes without a Transport: a literal that sets none or sets nil, new's, a
// variable declared without a value, and nil set on a client's Transport.
func checkClient(pass *analysis.Pass, node ast.Node) {
	info := pass.TypesInfo
	isClient := func(t types.Type) bool {
		named := names.FindNamed(t)
		return named != nil && names.FormatFull(named.Obj()) == client
	}
	var at ast.Node
	switch node := node.(type) {
	case *ast.CompositeLit:
		if isClient(info.TypeOf(node)) && !slices.ContainsFunc(node.Elts, func(elt ast.Expr) bool {
			kv, ok := elt.(*ast.KeyValueExpr)
			return ok && names.FindIdent(kv.Key).Name == transport && !info.Types[kv.Value].IsNil()
		}) {
			at = node
		}
	case *ast.CallExpr:
		if b, ok := info.Uses[names.FindIdent(node.Fun)].(*types.Builtin); ok && b.Name() == "new" && len(node.Args) == 1 &&
			isClient(info.TypeOf(node.Args[0])) {
			at = node
		}
	case *ast.ValueSpec:
		if node.Type != nil && len(node.Values) == 0 && isClient(info.TypeOf(node.Type)) {
			if _, pointer := types.Unalias(info.TypeOf(node.Type)).(*types.Pointer); !pointer {
				at = node
			}
		}
	case *ast.AssignStmt:
		for i, lhs := range node.Lhs {
			sel, ok := ast.Unparen(lhs).(*ast.SelectorExpr)
			if ok && sel.Sel.Name == transport && isClient(info.TypeOf(sel.X)) && len(node.Rhs) == len(node.Lhs) &&
				info.Types[node.Rhs[i]].IsNil() {
				at = node.Rhs[i]
			}
		}
	}
	if at != nil {
		pass.Reportf(at.Pos(), "an http.Client without a Transport sends through net/http's default one, which takes "+
			"its proxy from the environment: give it shared/direct's")
	}
}

// temporary are os's functions that make a temporary file or folder in the folder their first argument names, and in
// TMPDIR's when it is empty. Passed as a value, one may be called with an empty folder.
var temporary = map[string]bool{"os.MkdirTemp": true, "os.CreateTemp": true}

// markGiven marks the function call calls in given when it is a temporary one called with a folder: any first
// argument but the constant "".
func markGiven(pass *analysis.Pass, call *ast.CallExpr, given map[*ast.Ident]bool) {
	ident := names.FindIdent(call.Fun)
	fn, ok := pass.TypesInfo.Uses[ident].(*types.Func)
	if !ok || !temporary[fn.FullName()] || len(call.Args) == 0 {
		return
	}
	if value := pass.TypesInfo.Types[call.Args[0]].Value; value == nil || constant.StringVal(value) != "" {
		given[ident] = true
	}
}

// procfs are the paths that lead into /proc: /proc itself, and /dev/fd and /dev/core, symlinks into it, past which a
// .. climbs inside /proc rather than back to /dev; and Linux's symlinks to the standard descriptors in /proc/self/fd.
var procfs = []string{"/proc", "/dev/fd", "/dev/core", "/dev/stdin", "/dev/stdout", "/dev/stderr"}

// checkProc reports each constant path that leads into /proc (isIntoProc), written as a literal, a named constant, a sum
// of constants, or the leading constant arguments of filepath.Join or path.Join. A path built at run time is a matter
// for review.
func checkProc(pass *analysis.Pass, file *ast.File) {
	ast.Inspect(file, func(node ast.Node) bool {
		expr, ok := node.(ast.Expr)
		if !ok {
			return true
		}
		if value, ok := joinPath(pass, expr); ok && isIntoProc(value) {
			reportProc(pass, expr, value)
			return false
		}
		value := pass.TypesInfo.Types[expr].Value
		if value == nil || value.Kind() != constant.String {
			return true
		}
		if isIntoProc(constant.StringVal(value)) {
			reportProc(pass, expr, constant.StringVal(value))
		}
		return false // the outermost constant expression holds the path; its operands are reported with it
	})
}

func reportProc(pass *analysis.Pass, expr ast.Expr, value string) {
	pass.Reportf(expr.Pos(), "%q leads into /proc, which reads the environment and any memory past the rules: take "+
		"the value from the configuration, or propose the need", value)
}

// joinPath returns the leading constant arguments of a call of filepath.Join or path.Join, the path's start when a
// later argument is not constant, joined by single slashes but not cleaned, so that isIntoProc sees each element.
func joinPath(pass *analysis.Pass, expr ast.Expr) (string, bool) {
	call, ok := expr.(*ast.CallExpr)
	if !ok {
		return "", false
	}
	if fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func); !ok ||
		fn.FullName() != "path/filepath.Join" && fn.FullName() != "path.Join" {
		return "", false
	}
	var elements []string
	for _, arg := range call.Args { // a spread slice is not constant
		value := pass.TypesInfo.Types[arg].Value
		if value == nil || value.Kind() != constant.String {
			break
		}
		elements = append(elements, constant.StringVal(value))
	}
	p := strings.Join(elements, "/")
	for strings.Contains(p, "//") {
		p = strings.ReplaceAll(p, "//", "/")
	}
	return p, len(elements) > 0
}

// isIntoProc reports whether the path p leads into /proc: whether any of its prefixes, element by element and cleaned,
// is one of procfs or under it. This covers "//proc", "/./proc" and "/tmp/../proc", and "/dev/fd/../environ", which
// cleaning the whole path would make "/dev/environ" though the kernel resolves it through /dev/fd's symlink to
// /proc/self/environ. A relative path reaches /proc too, by climbing or from a working directory of / (systemd's
// default for a service), so it is judged from /, and .golangci.yml bans the calls that would resolve it from another
// folder; proc alone, relative, is a word.
func isIntoProc(p string) bool {
	if path.Clean(p) == "proc" {
		return false
	}
	elements := strings.Split(p, "/")
	for i := range elements {
		prefix := path.Clean("/" + strings.Join(elements[:i+1], "/")) // a relative path from /
		if scope.IsWithin(prefix, procfs...) {
			return true
		}
	}
	return false
}

func checkDecode(pass *analysis.Pass, call *ast.CallExpr) {
	fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func)
	if !ok {
		return
	}
	index, ok := decoders[fn.FullName()]
	if !ok || index >= len(call.Args) {
		return
	}
	if named := findOurs(pass.TypesInfo.TypeOf(call.Args[index])); named != nil {
		pass.Reportf(call.Pos(), "decoding into %s outside a boundary: decode once where it enters, then pass the typed value",
			named.Obj().Name())
	}
}

// findOurs returns the first named type of ours that typ holds, through pointers, slices, arrays, channels, and maps'
// keys and values (scope.ListElements).
func findOurs(typ types.Type) *types.Named {
	for _, held := range scope.ListElements(typ) {
		if named, ok := held.(*types.Named); ok && named.Obj().Pkg() != nil &&
			scope.IsUnder(named.Obj().Pkg().Path(), scope.Root) {
			return named
		}
	}
	return nil
}
