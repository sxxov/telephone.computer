// Package workspace reads go.work, so that every Go check covers exactly the workspace's modules and no task or
// program repeats their list.
package workspace

import (
	"cmp"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"

	"golang.org/x/mod/modfile"
)

// Default is the root's go.work: the v3 workspace, which a check covers unless it names another.
const Default = "go.work"

// Modules returns the module folders the root's go.work uses, relative to root, slash-separated and without a leading
// "./".
func Modules(root string) ([]string, error) { return Of(root, Default) }

// Resolve returns root, and the go.work file at work (slash-separated, relative to root; Default when empty), as the
// go command sees them: absolute, with symlinks resolved. The go command resolves go.work's folders through symlinks,
// so a folder it runs in must be resolved too, or it is not one of them.
func Resolve(root, work string) (dir, gowork string, err error) {
	dir, err = filepath.Abs(root)
	if err == nil {
		dir, err = filepath.EvalSymlinks(dir)
	}
	if err != nil {
		return "", "", err
	}
	return dir, filepath.Join(dir, filepath.FromSlash(cmp.Or(work, Default))), nil
}

// Env is the environment entry that makes the go command use the go.work file at gowork, or none when it is "off".
func Env(gowork string) string { return "GOWORK=" + gowork }

// Of returns the module folders that the go.work file at work (slash-separated, relative to root; Default when empty)
// uses, relative to root as Modules returns them.
func Of(root, work string) ([]string, error) {
	work = cmp.Or(work, Default)
	file := filepath.Join(root, filepath.FromSlash(work))
	data, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	parsed, err := modfile.ParseWork(file, data, nil)
	if err != nil {
		return nil, err
	}
	modules := make([]string, 0, len(parsed.Use))
	for _, use := range parsed.Use {
		dir := path.Join(path.Dir(work), filepath.ToSlash(use.Path))
		if path.IsAbs(filepath.ToSlash(use.Path)) || dir == ".." || strings.HasPrefix(dir, "../") {
			return nil, fmt.Errorf("%s: %s is outside the repository", file, use.Path)
		}
		modules = append(modules, dir)
	}
	if len(modules) == 0 {
		return nil, fmt.Errorf("%s uses no module", file)
	}
	return modules, nil
}

// Patterns returns one package pattern per module, such as ./core/..., for go list, go vet and golangci-lint. The
// workspace root holds no module, so ./... does not work there.
func Patterns(modules []string) []string {
	patterns := make([]string, len(modules))
	for i, module := range modules {
		patterns[i] = "./" + module + "/..."
	}
	return patterns
}

// Expand returns args with each argument that is exactly {modules} replaced by the module folders, and each that is
// exactly {patterns} replaced by their package patterns.
func Expand(args, modules []string) []string {
	var out []string
	for _, arg := range args {
		switch arg {
		case "{modules}":
			out = append(out, modules...)
		case "{patterns}":
			out = append(out, Patterns(modules)...)
		default:
			out = append(out, arg)
		}
	}
	return out
}
