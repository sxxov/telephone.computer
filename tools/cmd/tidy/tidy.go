package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/mod/modfile"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
)

// Tidy is one run over a repository's workspaces.
type Tidy struct {
	Root                   string
	Out                    io.Writer
	Check, DryRun, Verbose bool
}

// module is one workspace module: its folder, relative to the root, and its path.
type module struct{ dir, path string }

// Run tidies each go.work in works (relative to Root) and returns 0 when all is tidy (or now tidied), 1 when -check
// found something to change, 2 when tidy could not run.
func (t Tidy) Run(ctx context.Context, works []string) int {
	root, _, err := workspace.Resolve(t.Root, "")
	if err != nil {
		t.say("tidy: %v\n", err)
		return 2
	}
	t.Root = root
	var problems []string
	for _, work := range works {
		found, err := t.syncWorkspace(ctx, work)
		if err != nil {
			t.say("tidy: %s: %v\n", work, err)
			return 2
		}
		problems = append(problems, found...)
	}
	for _, problem := range problems {
		t.say("%s\n", problem)
	}
	if len(problems) > 0 {
		t.say("tidy: run `mise run tidy` and commit go.mod, go.sum, go.work and go.work.sum\n")
		return 1
	}
	return 0
}

func (t Tidy) syncWorkspace(ctx context.Context, work string) ([]string, error) {
	modules, err := t.listModules(work)
	if err != nil {
		return nil, err
	}
	_, gowork, err := workspace.Resolve(t.Root, work)
	if err != nil {
		return nil, err
	}
	var problems []string
	for _, m := range modules {
		found, err := t.syncModule(ctx, m, modules, gowork)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", m.dir, err)
		}
		problems = append(problems, found...)
	}
	if len(problems) > 0 {
		return problems, nil // a go.mod to fix first: the module graph may not load until it is
	}
	if problems, err = t.sync(ctx, work, gowork, modules); err != nil {
		return nil, err
	}
	sums, err := t.syncWorkSum(ctx, gowork)
	return append(problems, sums...), err
}

// syncModule puts m's replaces to workspace modules right, then tidies it, or with -check reports what it would change.
func (t Tidy) syncModule(ctx context.Context, m module, modules []module, gowork string) ([]string, error) {
	edits, err := t.syncReplaces(ctx, m, modules, gowork)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(t.Root, filepath.FromSlash(m.dir))
	switch {
	case t.Check && len(edits) > 0:
		return []string{fmt.Sprintf("%s/go.mod: replaces to workspace modules are not what it imports: %s",
			m.dir, strings.Join(edits, " "))}, nil
	case t.Check:
		out, err := t.goOut(ctx, dir, "off", "mod", "tidy", "-diff")
		if err != nil {
			return []string{fmt.Sprintf("%s: go mod tidy would change go.mod or go.sum:\n%s", m.dir, out)}, nil
		}
		return nil, nil
	case t.DryRun:
		if len(edits) > 0 {
			t.say("tidy: %s: %s\n", m.dir, command.FormatLine(slices.Concat([]string{"go", "mod", "edit"}, edits)...))
		}
		t.say("tidy: %s: GOWORK=off go mod tidy\n", m.dir)
		return nil, nil
	}
	if len(edits) > 0 {
		if out, err := t.goOut(ctx, dir, "", append([]string{"mod", "edit"}, edits...)...); err != nil {
			return nil, fmt.Errorf("%w\n%s", err, out)
		}
	}
	if out, err := t.goOut(ctx, dir, "off", "mod", "tidy"); err != nil {
		return nil, fmt.Errorf("%w\n%s", err, out)
	}
	return nil, nil
}

// syncReplaces returns the go mod edit flags that make m's replaces to workspace modules exactly those it imports,
// tests included.
func (t Tidy) syncReplaces(ctx context.Context, m module, modules []module, gowork string) ([]string, error) {
	dir := filepath.Join(t.Root, filepath.FromSlash(m.dir))
	if t.Verbose {
		args := workspace.ListPackageArgs(workspace.PackageFields, true, false, "./...")
		t.say("tidy: %s: %s\n", m.dir, command.FormatLine(slices.Concat([]string{workspace.FormatEnv(gowork), "go"}, args)...))
	}
	packages, err := workspace.ListPackages(ctx, dir, []string{workspace.FormatEnv(gowork)}, true, "./...")
	if err != nil {
		return nil, err
	}
	used := map[string]bool{}
	for _, pkg := range packages {
		if pkg.Module != nil {
			used[pkg.Module.Path] = true
		}
	}
	data, err := os.ReadFile(filepath.Join(dir, "go.mod"))
	if err != nil {
		return nil, err
	}
	file, err := modfile.Parse(filepath.Join(dir, "go.mod"), data, nil)
	if err != nil {
		return nil, err
	}
	var edits []string
	for _, other := range modules {
		if other.path == m.path {
			continue
		}
		target, err := filepath.Rel(filepath.FromSlash(m.dir), filepath.FromSlash(other.dir))
		if err != nil {
			return nil, err
		}
		target = filepath.ToSlash(target)
		if !strings.HasPrefix(target, "../") {
			target = "./" + target
		}
		i := slices.IndexFunc(file.Replace, func(r *modfile.Replace) bool {
			return r.Old.Path == other.path && r.Old.Version == "" // a replace of every version, as tidy writes
		})
		exact := i >= 0 && file.Replace[i].New.Path == target && file.Replace[i].New.Version == ""
		switch imports := used[other.path]; {
		case imports && !exact: // -replace overwrites a replace of every version that points elsewhere
			edits = append(edits, "-replace="+other.path+"="+target)
		case !imports && i >= 0:
			edits = append(edits, "-dropreplace="+other.path)
		}
	}
	return edits, nil
}

// syncWorkSum lists the workspace's whole module graph, which makes the go command add any sum it lacks to go.work.sum,
// and reports, under -check, a go.work.sum that had to grow.
func (t Tidy) syncWorkSum(ctx context.Context, gowork string) ([]string, error) {
	sum := workspace.FormatWorkSum(gowork)
	before, err := os.ReadFile(sum)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if t.DryRun {
		t.say("tidy: go list -m all, to complete %s\n", filepath.Base(sum))
		return nil, nil
	}
	if out, err := t.goOut(ctx, filepath.Dir(gowork), gowork, "list", "-m", "all"); err != nil {
		return nil, fmt.Errorf("%w\n%s", err, out)
	}
	after, err := os.ReadFile(sum)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if t.Check && !bytes.Equal(before, after) {
		rel, err := filepath.Rel(t.Root, sum)
		if err != nil {
			rel = sum
		}
		return []string{fmt.Sprintf("%s lacked sums the workspace needs; the go command has added them: commit it",
			filepath.ToSlash(rel))}, nil
	}
	return nil, nil
}

// listModules reads the module paths of work's modules.
func (t Tidy) listModules(work string) ([]module, error) {
	dirs, err := workspace.ReadModules(t.Root, work)
	if err != nil {
		return nil, err
	}
	modules := make([]module, 0, len(dirs))
	for _, dir := range dirs {
		file := filepath.Join(t.Root, filepath.FromSlash(dir), "go.mod")
		data, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		path := modfile.ModulePath(data)
		if path == "" {
			return nil, fmt.Errorf("%s names no module", file)
		}
		modules = append(modules, module{dir: dir, path: path})
	}
	return modules, nil
}

// goOut runs go in dir with GOWORK set to gowork (unchanged when empty) and returns its combined output.
func (t Tidy) goOut(ctx context.Context, dir, gowork string, args ...string) (string, error) {
	var out bytes.Buffer
	spec := command.Spec{Dir: dir, Stdout: &out, Stderr: &out}
	if gowork != "" {
		spec.Env = []string{workspace.FormatEnv(gowork)}
	}
	if t.Verbose {
		rel, err := filepath.Rel(t.Root, dir)
		if err != nil || scope.IsWithin(filepath.ToSlash(rel), "..") { // such as sync's copy of the workspace
			rel = dir
		}
		t.say("tidy: %s: %s\n", filepath.ToSlash(rel),
			command.FormatLine(slices.Concat([]string{workspace.FormatEnv(gowork), "go"}, args)...))
	}
	err := command.Run(ctx, spec, "go", args...)
	return out.String(), err
}

func (t Tidy) say(format string, args ...any) { _, _ = fmt.Fprintf(t.Out, format, args...) }
