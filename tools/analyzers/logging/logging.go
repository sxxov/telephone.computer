// Package logging holds what the server's log lines carry to text its code wrote (RFC §7.4). shared/logging keeps
// only the attributes its Attr makes, and an error report only what those place in it; in server/ and shared/, whose
// code the server runs too, outside tests and generated code, this analyzer closes the routes around them:
//   - a message is a constant, a literal or a named one, as alert.DiskFull is. Each *slog.Logger method that takes one,
//     and each interface method of the same name and signature, is called with a constant and never taken as a value;
//     slog.NewRecord, never taken as a value, takes a constant too, and a slog.Record's message is one. Only
//     shared/logging, whose handlers pass on the records its logger made, may give a record another record's message;
//   - a logging.Name, which Attr.LogKind and Attr.LogSet log and an error report keeps as a tag, is converted only
//     from a constant, so it names what the code chose and never a user or a sender;
//   - no decoder or scanner writes a Name, a Spec or a record (decoded.go): none, nor a pointer, map or slice that holds
//     one, is converted to an interface, and no generated file types a value as a Name;
//   - a connect.Spec, whose procedure Attr.LogProcedure logs and an error report names its transaction by, is
//     Connect's own: none is built, converted or has a field written, but in the tests' shared helpers
//     (scope.Harness), which hand a gate the Spec a test's call would carry;
//   - the logger goes to no dependency, a module outside the repository and the standard library, which would log text
//     of its own: no *slog.Logger, slog.Handler or *log.Logger is passed to one or set in its structs' fields. In the
//     standard library only log/slog and net/http log: slog.NewLogLogger, which turns what it is given into messages,
//     takes only a handler shared/logging made, such as WrapHTTPErrors for http.Server's ErrorLog, and no *log.Logger
//     method is called.
//
// In code the core runs, core/ and shared/ but shared/logging, tests included, it holds an error to being logged by
// its class alone (core.go). In all product code, tests aside, it holds bridgev2's logger to the one
// core/bridge/log.go builds, which drops each event's text and fields: no other zerolog logger that writes or hooks
// (zerolog.go). The log package and slog's package-level logging functions are depguard's and forbidigo's to refuse
// (.golangci.yml).
package logging

import (
	"go/ast"
	"go/token"
	"go/types"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/given"
	"telephone.computer/tools/internal/holds"
	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/reach"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, in server/ and shared/, a log message that is no constant, a logging.Name made from a value, a
// connect.Spec the code built, and the logger handed to a dependency; in code the core runs, a way round logging an
// error by its class alone (core.go); and in product code, a zerolog logger built or hooked outside bridge.WrapLog
// (zerolog.go).
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "logging",
	Doc: "reports, in server/ and shared/, a log message that is no constant, a logging.Name made from a value, a " +
		"connect.Spec the code built, and the logger handed to a dependency, which logs text of its own; in code " +
		"the core runs, logging.Attrs.LogErr selected or reached through an interface, which logs an error's text; and " +
		"in product code, a zerolog logger given a writer or a hook outside bridge.WrapLog, which drops what " +
		"bridgev2 logs",
	Run:      run,
	Requires: []*analysis.Analyzer{given.Analyzer},
})

const slogPath = "log/slog"

// messages are the *slog.Logger methods that take a message, each with its message's place among the arguments.
var messages = map[string]int{
	"Debug": 0, "Info": 0, "Warn": 0, "Error": 0,
	"DebugContext": 1, "InfoContext": 1, "WarnContext": 1, "ErrorContext": 1,
	"Log": 2, "LogAttrs": 2,
}

// options are lint.yml's settings for the rule: the one function that builds bridgev2's logger.
type options struct {
	Zerolog zerologOwner `yaml:"zerolog"`
}

var settings = scope.ReadSettings[options](scope.Lint.Analyzers, "logging")

type checker struct {
	pass    *analysis.Pass
	logger  *types.Named     // log/slog's Logger, when the package reaches log/slog
	handler *types.Interface // log/slog's Handler, likewise
	own     bool             // in shared/logging, whose handlers pass on the records its logger made
	harness bool             // in the tests' shared helpers (scope.Harness), which may build a Spec as a test does
	held    *holds.Finder    // of the owned types (decoded.go), through the fields reflection reaches
	named   *holds.Finder    // of logging.Name alone, likewise (checkGenerated)
	index   *given.Index     // given's, of the files outside tests and generated code, which says what is called
}

func run(pass *analysis.Pass) (any, error) {
	if scope.IsProduct(pass) {
		if err := checkZerolog(pass); err != nil {
			return nil, err
		}
	}
	if isCoreRun(pass.Pkg.Path()) {
		if err := checkCoreErrText(pass); err != nil {
			return nil, err
		}
	}
	if !scope.IsUnder(pass.Pkg.Path(), scope.ServerRuns...) {
		return nil, nil
	}
	c := &checker{
		pass: pass, own: scope.IsUnder(pass.Pkg.Path(), scope.Logging), harness: scope.IsUnder(pass.Pkg.Path(), scope.Harness...),
		held: holds.New(isOwned, holds.MatchReflected, holds.MatchEveryNamed), named: holds.New(isName, holds.MatchReflected, holds.MatchEveryNamed),
	}
	if slog := reach.FindImported(pass.Pkg, slogPath); slog != nil {
		if logger, ok := slog.Scope().Lookup("Logger").(*types.TypeName); ok {
			c.logger, _ = logger.Type().(*types.Named)
		}
		if handler, ok := slog.Scope().Lookup("Handler").(*types.TypeName); ok {
			c.handler, _ = handler.Type().Underlying().(*types.Interface)
		}
	}
	for _, file := range pass.Files {
		if scope.IsGeneratedFile(pass, file) {
			c.checkDecodedGenerated(file)
		}
	}
	c.index = pass.ResultOf[given.Analyzer].(*given.Index)
	for _, file := range c.index.Files() { // the package's own code
		ast.PreorderStack(file, nil, func(node ast.Node, stack []ast.Node) bool {
			c.checkDecodedConversion(node, stack)
			switch node := node.(type) {
			case *ast.Ident:
				c.checkIdent(node)
			case *ast.SelectorExpr:
				c.checkSelector(node)
			case *ast.CallExpr:
				c.checkCall(node)
			case *ast.CompositeLit:
				c.checkLiteral(node)
			case *ast.AssignStmt:
				for i, lhs := range node.Lhs {
					var rhs ast.Expr
					if len(node.Lhs) == len(node.Rhs) {
						rhs = node.Rhs[i]
					}
					c.checkWrite(lhs, rhs)
				}
			case *ast.IncDecStmt:
				c.checkWrite(node.X, nil)
			case *ast.UnaryExpr:
				if node.Op == token.AND {
					c.checkWrite(node.X, nil)
				}
			}
			return true
		})
	}
	return nil, nil
}

// is reports whether t is, or points to, the type pkgPath.name.
func is(t types.Type, pkgPath, name string) bool {
	named := names.FindNamed(t)
	return named != nil && names.FormatFull(named.Obj()) == pkgPath+"."+name
}

// isConstant reports whether expr is a constant: a literal, a named constant, or an expression of them.
func (c *checker) isConstant(expr ast.Expr) bool {
	tv, ok := c.pass.TypesInfo.Types[expr]
	return ok && tv.Value != nil
}

// findMessageAt returns where the message of a call to fn goes among its arguments, when fn takes one: a *slog.Logger
// method, or an interface method of the same name and signature, which may hold a *slog.Logger.
func (c *checker) findMessageAt(fn *types.Func) (int, bool) {
	at, ok := messages[fn.Name()]
	sig, _ := fn.Type().(*types.Signature)
	if !ok || sig == nil || sig.Recv() == nil || c.logger == nil {
		return 0, false
	}
	if is(sig.Recv().Type(), slogPath, "Logger") {
		return at, true
	}
	if !types.IsInterface(sig.Recv().Type()) {
		return 0, false
	}
	method, _, _ := types.LookupFieldOrMethod(types.NewPointer(c.logger), false, c.logger.Obj().Pkg(), fn.Name())
	return at, method != nil && types.Identical(method.Type(), fn.Type()) // receivers aside
}

// checkSelector reports a message method taken as a value or a method expression, whose message no call shows, and
// any method of a *log.Logger.
func (c *checker) checkSelector(sel *ast.SelectorExpr) {
	selection := c.pass.TypesInfo.Selections[sel]
	if selection == nil || selection.Kind() == types.FieldVal {
		return
	}
	fn, ok := selection.Obj().(*types.Func)
	if !ok {
		return
	}
	if is(selection.Recv(), "log", "Logger") {
		c.pass.Reportf(sel.Sel.Pos(), "uses (*log.Logger).%s: the server's one *log.Logger is http.Server's ErrorLog, "+
			"for net/http's own lines, which logging.WrapHTTPErrors keeps from the message", fn.Name())
		return
	}
	if _, ok := c.findMessageAt(fn); !ok {
		return
	}
	if selection.Kind() == types.MethodVal && !c.index.IsValued(sel.Sel) {
		return
	}
	c.pass.Reportf(sel.Sel.Pos(), "%s taken as a value logs a message no rule sees: call it, with a constant message",
		fn.Name())
}

// checkIdent reports slog.NewRecord taken as a value, whose message no call shows.
func (c *checker) checkIdent(id *ast.Ident) {
	if fn, ok := c.pass.TypesInfo.Uses[id].(*types.Func); ok && names.FormatFull(fn) == slogPath+".NewRecord" &&
		c.index.IsValued(id) {
		c.pass.Reportf(id.Pos(), "slog.NewRecord taken as a value makes a record whose message no rule sees: call it, "+
			"with a constant message")
	}
}

// checkCall reports a call with a message that is no constant, a conversion to a logging.Name of a value or to a
// connect.Spec, and the logger handed to a dependency.
func (c *checker) checkCall(call *ast.CallExpr) {
	if tv, ok := c.pass.TypesInfo.Types[call.Fun]; ok && tv.IsType() {
		switch {
		case is(tv.Type, scope.Logging, "Name") && len(call.Args) == 1 && !c.isConstant(call.Args[0]):
			c.pass.Reportf(call.Pos(), "logging.Name of a value: a Name is one of the code's own constants, never a "+
				"user's or a sender's")
		case is(tv.Type, scope.Connect, "Spec"):
			c.reportSpec(call.Pos())
		}
		return
	}
	fn, ok := typeutil.Callee(c.pass.TypesInfo, call).(*types.Func)
	if !ok {
		return
	}
	if sel, ok := ast.Unparen(call.Fun).(*ast.SelectorExpr); ok {
		if selection := c.pass.TypesInfo.Selections[sel]; selection != nil && selection.Kind() == types.MethodVal {
			if at, ok := c.findMessageAt(fn); ok && at < len(call.Args) && !c.isConstant(call.Args[at]) {
				c.pass.Reportf(call.Args[at].Pos(), "the message %s logs is no constant: log a literal or a named "+
					"constant, and what varies through logging.Attr", fn.Name())
			}
		}
	}
	switch {
	case fn.FullName() == slogPath+".NewRecord" && len(call.Args) == 4 && !c.recordMessage(call.Args[2]):
		c.pass.Reportf(call.Args[2].Pos(), "a record's message is a constant")
	case fn.FullName() == slogPath+".NewLogLogger" && len(call.Args) == 2 && !c.isMadeByLogging(call.Args[0]):
		c.pass.Reportf(call.Args[0].Pos(), "slog.NewLogLogger turns the text it is given into messages: give it a "+
			"handler shared/logging made for it, as WrapHTTPErrors")
	case fn.Pkg() != nil && isDependency(fn.Pkg().Path()):
		for _, arg := range call.Args {
			if c.isLoggerType(c.pass.TypesInfo.TypeOf(arg)) {
				c.pass.Reportf(arg.Pos(), "hands the logger to %s, which logs text of its own", fn.FullName())
			}
		}
	}
}

// recordMessage reports whether expr may be a record's message: a constant, or in shared/logging the message of a
// record its logger made.
func (c *checker) recordMessage(expr ast.Expr) bool {
	if c.isConstant(expr) {
		return true
	}
	sel, ok := ast.Unparen(expr).(*ast.SelectorExpr)
	return c.own && ok && c.findField(sel, slogPath, "Record") == "Message"
}

// findField returns the name of the field sel selects when it is one of pkgPath.typeName's own, through embedding, or
// "".
func (c *checker) findField(sel *ast.SelectorExpr, pkgPath, typeName string) string {
	selection := c.pass.TypesInfo.Selections[sel]
	if selection == nil || selection.Kind() != types.FieldVal {
		return ""
	}
	if v := selection.Obj(); names.FormatFull(v) == pkgPath+"."+typeName+"."+v.Name() {
		return v.Name()
	}
	return ""
}

func (c *checker) reportSpec(pos token.Pos) {
	if c.harness {
		return
	}
	c.pass.Reportf(pos, "builds a connect.Spec: a Spec is Connect's own, whose procedure the log keeps and an error "+
		"report names its transaction by")
}

// checkLiteral reports a connect.Spec literal, a slog.Record literal whose message is no constant, and the logger set
// in a field of a dependency's struct.
func (c *checker) checkLiteral(lit *ast.CompositeLit) {
	t := c.pass.TypesInfo.TypeOf(lit)
	if is(t, scope.Connect, "Spec") {
		c.reportSpec(lit.Pos())
		return
	}
	named := names.FindNamed(t)
	if named == nil || named.Obj().Pkg() == nil {
		return
	}
	st, ok := named.Underlying().(*types.Struct)
	if !ok {
		return
	}
	for i, elt := range lit.Elts {
		f, value := (*types.Var)(nil), elt
		if kv, ok := elt.(*ast.KeyValueExpr); ok {
			value = kv.Value
			if key, ok := kv.Key.(*ast.Ident); ok {
				f, _ = c.pass.TypesInfo.Uses[key].(*types.Var)
			}
		} else if i < st.NumFields() {
			f = st.Field(i)
		}
		if f == nil {
			continue
		}
		switch {
		case is(t, slogPath, "Record") && f.Name() == "Message" && !c.recordMessage(value):
			c.pass.Reportf(value.Pos(), "a record's message is a constant")
		case isDependency(named.Obj().Pkg().Path()) && c.isLoggerType(c.pass.TypesInfo.TypeOf(value)):
			c.pass.Reportf(value.Pos(), "hands the logger to %s.%s, which logs text of its own",
				named.Obj().Pkg().Path(), f.Name())
		}
	}
}

// checkWrite reports a write to a connect.Spec's field, a record's message set to what is no constant, and the logger
// set in a field of a dependency's struct. rhs is what is written, or nil when it is not one expression, or the
// field's address is taken.
func (c *checker) checkWrite(lhs, rhs ast.Expr) {
	sel, ok := ast.Unparen(lhs).(*ast.SelectorExpr)
	if !ok {
		return
	}
	switch {
	case c.findField(sel, scope.Connect, "Spec") != "":
		c.reportSpec(sel.Sel.Pos())
	case c.findField(sel, slogPath, "Record") == "Message" && (rhs == nil || !c.recordMessage(rhs)):
		c.pass.Reportf(sel.Sel.Pos(), "a record's message is a constant")
	case rhs != nil && c.findDependencyField(sel) != "" && c.isLoggerType(c.pass.TypesInfo.TypeOf(rhs)):
		c.pass.Reportf(rhs.Pos(), "hands the logger to %s, which logs text of its own", c.findDependencyField(sel))
	}
}

// formatShort writes t with each package by its name, as code here does.
func formatShort(t types.Type) string {
	return types.TypeString(t, func(p *types.Package) string { return p.Name() })
}

// isOwned reports whether t is one of the owned types.
func isOwned(t types.Type) bool {
	named, ok := types.Unalias(t).(*types.Named)
	return ok && owned[names.FormatFull(named.Obj())]
}

// isName reports whether t is logging.Name, by any alias.
func isName(t types.Type) bool {
	named, ok := types.Unalias(t).(*types.Named)
	return ok && names.FormatFull(named.Obj()) == scope.Logging+".Name"
}

// isMadeByLogging reports whether expr is what a function of shared/logging returns.
func (c *checker) isMadeByLogging(expr ast.Expr) bool {
	call, ok := ast.Unparen(expr).(*ast.CallExpr)
	if !ok {
		return false
	}
	fn, ok := typeutil.Callee(c.pass.TypesInfo, call).(*types.Func)
	return ok && fn.Pkg() != nil && fn.Pkg().Path() == scope.Logging
}

// isLoggerType reports whether a value of type t logs: a *slog.Logger, a *log.Logger or a slog.Handler.
func (c *checker) isLoggerType(t types.Type) bool {
	if t == nil {
		return false
	}
	if _, basic := t.Underlying().(*types.Basic); basic {
		return false
	}
	return is(t, slogPath, "Logger") || is(t, "log", "Logger") || c.handler != nil && types.Implements(t, c.handler)
}

// owned are the types whose values are the code's own: what the log keeps as a Name, a procedure or a message.
var owned = map[string]bool{scope.Logging + ".Name": true, scope.Connect + ".Spec": true, slogPath + ".Record": true}
