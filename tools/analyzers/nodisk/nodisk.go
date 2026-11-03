// Package nodisk reports file creation and file writes on the content path. Raw content never reaches disk (C21,
// RFC §7.4): server/ingest and server/llm hold it in memory alone, so neither creates a file or a folder, opens one
// for writing, writes, links, renames or truncates one, whatever name or folder the caller, a variable or the
// environment gives. A rule on the folder alone cannot hold this: var dir string; os.MkdirTemp(dir, …) writes to
// TMPDIR. Tests are not reported: a test's files are its temporary folder's.
package nodisk

import (
	"go/ast"
	"go/constant"
	"go/types"
	"syscall"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/scope"
)

// Analyzer reports, outside tests of the content path, each use of a function that creates or writes a file, and
// each open whose flags are not a constant that reads alone.
var Analyzer = &analysis.Analyzer{
	Name: "nodisk",
	Doc: "reports file creation and file writes in server/ingest and server/llm, which hold raw content in memory " +
		"alone",
	Run: run,
}

// writers create, write, link, rename or truncate a file, or make a folder, called or passed as a value.
var writers = map[string]bool{
	"os.Create": true, "os.CreateTemp": true, "os.Mkdir": true, "os.MkdirAll": true, "os.MkdirTemp": true,
	"os.WriteFile": true, "os.Link": true, "os.Symlink": true, "os.Rename": true, "os.Truncate": true, "os.CopyFS": true,
	"(*os.Root).Create": true, "(*os.Root).Mkdir": true, "(*os.Root).MkdirAll": true, "(*os.Root).WriteFile": true,
	"(*os.Root).Link": true, "(*os.Root).Symlink": true, "(*os.Root).Rename": true,
	"io/ioutil.WriteFile": true, "io/ioutil.TempFile": true, "io/ioutil.TempDir": true,
	"syscall.Creat": true, "syscall.Mkdir": true, "syscall.Mkdirat": true, "syscall.Link": true,
	"syscall.Symlink": true, "syscall.Rename": true, "syscall.Truncate": true,
}

// openers open a file with the flags at the given argument: reading alone is allowed.
var openers = map[string]int{
	"os.OpenFile": 1, "(*os.Root).OpenFile": 1, "syscall.Open": 1, "syscall.Openat": 2,
}

// writing are the flags that create a file or open one for writing.
const writing = syscall.O_WRONLY | syscall.O_RDWR | syscall.O_CREAT | syscall.O_APPEND | syscall.O_TRUNC

func run(pass *analysis.Pass) (any, error) {
	if !scope.Under(pass.Pkg.Path(), scope.ContentPath...) {
		return nil, nil
	}
	for _, file := range pass.Files {
		if scope.TestFile(pass, file) {
			continue
		}
		// The opens whose flags read alone, by the identifier of the function they call.
		reading := map[*ast.Ident]bool{}
		ast.Inspect(file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.CallExpr:
				fn, ok := typeutil.Callee(pass.TypesInfo, node).(*types.Func)
				if index, opens := openers[name(fn)]; ok && opens && index < len(node.Args) &&
					readsAlone(pass, node.Args[index]) {
					reading[callee(node.Fun)] = true
				}
			case *ast.Ident:
				fn, ok := pass.TypesInfo.Uses[node].(*types.Func)
				if !ok || reading[node] {
					return true
				}
				if _, opens := openers[name(fn)]; opens {
					pass.Reportf(node.Pos(), "%s may create or write a file: the content path opens files for reading "+
						"alone, with constant flags", name(fn))
				} else if writers[name(fn)] {
					pass.Reportf(node.Pos(), "%s writes to disk: the content path holds raw content in memory alone",
						name(fn))
				}
			}
			return true
		})
	}
	return nil, nil
}

// name is fn's full name, such as os.Create or (*os.Root).Create.
func name(fn *types.Func) string {
	if fn == nil {
		return ""
	}
	return fn.FullName()
}

// callee is the identifier that names the function a call's fun expression calls.
func callee(fun ast.Expr) *ast.Ident {
	switch fun := ast.Unparen(fun).(type) {
	case *ast.Ident:
		return fun
	case *ast.SelectorExpr:
		return fun.Sel
	}
	return nil
}

// readsAlone says flags is a constant with none of the writing flags.
func readsAlone(pass *analysis.Pass, flags ast.Expr) bool {
	value := pass.TypesInfo.Types[flags].Value
	if value == nil || value.Kind() != constant.Int {
		return false
	}
	n, exact := constant.Int64Val(value)
	return exact && n&writing == 0
}
