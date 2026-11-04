// Package nodisk reports file creation and file writes on the content path. It is a first cut, a list of os's,
// io/ioutil's and syscall's file calls: golang.org/x/sys/unix, a descriptor os.NewFile wraps, and syscall's other
// writes (Write, Pwrite, Ftruncate, Mknod) still get past it until the content path's rules are an import allowlist.
// golangci-lint already refuses starting a process, raw system calls, Openat, heap dumps and SetTraceback.
//
// Raw content never reaches disk (C21, RFC §7.4): server/ingest and server/llm hold it in memory alone, so neither
// creates a file or a folder, opens one for writing, writes, links, renames or truncates one, whatever name or folder
// the caller, a variable or the environment gives. A rule on the folder alone cannot hold this: var dir string;
// os.MkdirTemp(dir, …) writes to TMPDIR. Tests are not reported: a test's files are its temporary folder's.
package nodisk

import (
	"go/ast"
	"go/constant"
	"syscall"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/types/typeutil"

	"telephone.computer/tools/internal/names"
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
				if index, opens := openers[names.Full(typeutil.Callee(pass.TypesInfo, node))]; opens &&
					index < len(node.Args) && readsAlone(pass, node.Args[index]) {
					reading[names.Ident(node.Fun)] = true
				}
			case *ast.Ident:
				name := names.Full(pass.TypesInfo.Uses[node])
				if reading[node] {
					return true
				}
				if _, opens := openers[name]; opens {
					pass.Reportf(node.Pos(), "%s may create or write a file: the content path opens files for reading "+
						"alone, with constant flags", name)
				} else if writers[name] {
					pass.Reportf(node.Pos(), "%s writes to disk: the content path holds raw content in memory alone", name)
				}
			}
			return true
		})
	}
	return nil, nil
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
