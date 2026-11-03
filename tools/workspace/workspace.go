// Package workspace reads go.work, so that every Go check covers exactly the workspace's modules and no task or
// program repeats their list.
package workspace

import (
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"

	"golang.org/x/mod/modfile"
)

// Modules returns the module folders go.work uses, relative to root, slash-separated and without a leading "./".
func Modules(root string) ([]string, error) {
	file := filepath.Join(root, "go.work")
	data, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	work, err := modfile.ParseWork(file, data, nil)
	if err != nil {
		return nil, err
	}
	modules := make([]string, 0, len(work.Use))
	for _, use := range work.Use {
		dir := path.Clean(filepath.ToSlash(use.Path))
		if path.IsAbs(dir) || dir == ".." || strings.HasPrefix(dir, "../") {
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
