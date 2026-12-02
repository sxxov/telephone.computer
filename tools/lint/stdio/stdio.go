// Package stdio keeps the code the core runs off the process's standard output and error, and off the system log.
// gomobile's binds hand descriptors 1 and 2 to the device's log, logcat on Android and os_log on iOS, so whatever the
// core's own code wrote there would reach it past shared/logging's allowlist: a message's text from WhatsApp as
// readily as a field the schema declares content (RFC §7.4, C21). The content analyzer judges what reaches a print by
// the schema's fields; this rule refuses the output itself, so nothing the core holds reaches it, whatever its type.
//
// The code the core runs is scope.CoreRuns's, but a main package's, which no bind links and whose output is a
// terminal's. Tests and generated code are not judged. Refused, used in any way:
//   - os.Stdout and os.Stderr, so no write, writer, logger or copy is made of them;
//   - fmt.Print, Printf and Println, which write to os.Stdout;
//   - syscall's and golang.org/x/sys/unix's Stdout and Stderr, and a constant 1 or 2 as a descriptor (a parameter
//     whose name says fd, or Darwin's Dup2's from and to) of a function of os, syscall or unix: os.NewFile(2, name),
//     syscall.Write(1, p), unix.Dup2(2, fd);
//   - an import of log/syslog, the system log.
//
// Everywhere in product code, forbidigo refuses the print builtins, depguard the log package and forbidigo slog's
// default logger, which write to standard error, and boundary a constant path to /dev/stdout, /dev/stderr or
// /dev/fd. A descriptor or path computed at run time is a matter for review, and so is what a dependency writes. A core
// logger to the device's log, once one is needed, is the one file this rule exempts, by proposal.
package stdio

import (
	"go/ast"
	"go/constant"
	"go/types"
	"strconv"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, in the core's and the shared module's own code but a main package's, a use of standard output or
// error, or of the system log.
var Analyzer = scope.Confine(&analysis.Analyzer{
	Name: "stdio",
	Doc: "reports, in the code the core runs, standard output and error, which the binds send to the device's log, " +
		"and the system log",
	Run: run,
})

const unix = "golang.org/x/sys/unix"

// refused are the names that reach standard output or error, by names.FormatFull.
var refused = map[string]bool{
	"os.Stdout": true, "os.Stderr": true,
	"fmt.Print": true, "fmt.Printf": true, "fmt.Println": true,
	"syscall.Stdout": true, "syscall.Stderr": true,
	unix + ".Stdout": true, unix + ".Stderr": true,
}

// numbered are the packages whose functions take a descriptor as a number.
var numbered = map[string]bool{"os": true, "syscall": true, unix: true}

const why = "which the binds send to the device's log: log through the core's logger"

func run(pass *analysis.Pass) (any, error) {
	if !scope.IsUnder(pass.Pkg.Path(), scope.CoreRuns...) || strings.TrimSuffix(pass.Pkg.Name(), "_test") == "main" {
		return nil, nil
	}
	for _, file := range pass.Files {
		if !scope.IsCodeFile(pass, file) {
			continue
		}
		for _, spec := range file.Imports {
			if path, _ := strconv.Unquote(spec.Path.Value); path == "log/syslog" &&
				(spec.Name == nil || spec.Name.Name != "_") {
				pass.Reportf(spec.Pos(), "log/syslog writes to the system log, the device's log: log through the core's logger")
			}
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.Ident:
				if name := names.FormatFull(pass.TypesInfo.Uses[node]); refused[name] {
					pass.Reportf(node.Pos(), "%s writes to standard output or error, %s", name, why)
				}
			case *ast.CallExpr:
				checkDescriptors(pass, node)
			}
			return true
		})
	}
	return nil, nil
}

// checkDescriptors reports a constant 1 or 2 that call passes as a descriptor to a function of os, syscall or unix,
// unless a refused name says it, which is reported as itself.
func checkDescriptors(pass *analysis.Pass, call *ast.CallExpr) {
	fn, ok := typeutil.Callee(pass.TypesInfo, call).(*types.Func)
	if !ok || fn.Pkg() == nil || !numbered[fn.Pkg().Path()] {
		return
	}
	signature := fn.Signature()
	for i, arg := range call.Args {
		if i >= signature.Params().Len() || signature.Variadic() && i >= signature.Params().Len()-1 {
			return
		}
		param := signature.Params().At(i)
		value := pass.TypesInfo.Types[arg].Value
		if !isDescriptor(param) || value == nil || value.Kind() != constant.Int || isNamed(pass, arg) {
			continue
		}
		if n, exact := constant.Int64Val(value); exact && (n == 1 || n == 2) {
			pass.Reportf(arg.Pos(), "%s's %s is descriptor %d, standard %s, %s", fn.FullName(), param.Name(), n,
				map[int64]string{1: "output", 2: "error"}[n], why)
		}
	}
}

// isDescriptor reports whether param takes a descriptor: a number whose name says fd, as most do, or from or to, as
// Darwin's Dup2 names its two.
func isDescriptor(param *types.Var) bool {
	basic, ok := param.Type().Underlying().(*types.Basic)
	if !ok || basic.Info()&types.IsInteger == 0 {
		return false
	}
	name := strings.ToLower(param.Name())
	return strings.Contains(name, "fd") || name == "from" || name == "to"
}

// isNamed reports whether expr holds a refused name, such as syscall.Stderr in uintptr(syscall.Stderr).
func isNamed(pass *analysis.Pass, expr ast.Expr) bool {
	found := false
	ast.Inspect(expr, func(node ast.Node) bool {
		if ident, ok := node.(*ast.Ident); ok && refused[names.FormatFull(pass.TypesInfo.Uses[ident])] {
			found = true
		}
		return !found
	})
	return found
}
