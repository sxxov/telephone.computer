package git_test

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/git"
)

// Local is the list git itself gives for the variables that point it at a repository.
func TestLocalIsGits(t *testing.T) {
	out, err := git.Output("", "rev-parse", "--local-env-vars")
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Fields(out); !slices.Equal(slices.Sorted(slices.Values(got)), slices.Sorted(slices.Values(git.Local))) {
		t.Fatalf("git rev-parse --local-env-vars = %q; Local = %q", got, git.Local)
	}
}

func TestEnviron(t *testing.T) {
	t.Setenv("GIT_DIR", "/elsewhere/.git")
	t.Setenv("GIT_INDEX_FILE", "/elsewhere/index")
	t.Setenv("GIT_CONFIG_GLOBAL", "/dev/null")
	env := git.Environ()
	for _, entry := range env {
		if strings.HasPrefix(entry, "GIT_DIR=") || strings.HasPrefix(entry, "GIT_INDEX_FILE=") {
			t.Errorf("Environ kept %s", entry)
		}
	}
	if !slices.Contains(env, "GIT_CONFIG_GLOBAL=/dev/null") {
		t.Error("Environ dropped GIT_CONFIG_GLOBAL, which names no repository")
	}
}

// No tool runs git but through this package: a call of exec.Command or exec.CommandContext naming "git" anywhere
// else in tools/ fails.
func TestNoToolRunsGitItself(t *testing.T) {
	root, self := filepath.Join("..", ".."), filepath.Join("..", "..", "internal", "git")
	fset := token.NewFileSet()
	checked := 0
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		switch {
		case err != nil:
			return err
		case entry.IsDir() && entry.Name() == "testdata":
			return filepath.SkipDir
		case entry.IsDir() || !strings.HasSuffix(path, ".go") || filepath.Dir(path) == self:
			return nil
		}
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		checked++
		ast.Inspect(file, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok && runsGit(call) {
				t.Errorf("%s: runs git itself: use telephone.computer/tools/internal/git", fset.Position(call.Pos()))
			}
			return true
		})
		return nil
	})
	if err != nil || checked == 0 {
		t.Fatalf("walked %d files: %v", checked, err)
	}
}

// runsGit reports whether call is exec.Command("git", ...) or exec.CommandContext(ctx, "git", ...).
func runsGit(call *ast.CallExpr) bool {
	sel, ok := call.Fun.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	if pkg, ok := sel.X.(*ast.Ident); !ok || pkg.Name != "exec" {
		return false
	}
	name := map[string]int{"Command": 0, "CommandContext": 1}
	i, ok := name[sel.Sel.Name]
	if !ok || len(call.Args) <= i {
		return false
	}
	lit, ok := call.Args[i].(*ast.BasicLit)
	return ok && lit.Value == `"git"`
}

func TestOutputCarriesGitsMessage(t *testing.T) {
	_, err := git.Output(t.TempDir(), "rev-parse", "HEAD")
	if err == nil || !strings.Contains(err.Error(), "git rev-parse HEAD") || !strings.Contains(err.Error(), "not a git repository") {
		t.Fatalf("err = %v; want git's own message", err)
	}
}
