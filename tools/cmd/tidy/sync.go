package main

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/mod/modfile"

	"telephone.computer/tools/internal/files"
	"telephone.computer/tools/internal/workspace"
)

// sync makes each workspace module require what the workspace builds it with, as go work sync writes it. The
// workspace builds every module at the highest version any of its modules requires, gomobile's bind and the server's
// image included, so without sync a bump in tools moves the core the apps ship while core/go.mod names the old version.
//
// go work sync has no -diff, and check's other tasks read the go.mod files while it runs, so -check runs it over a copy
// (mirror) and compares. Otherwise it syncs in place, then tidies again each module whose go.mod it changed: in the
// workspace go work sync finds sums in the other modules' go.sum, so it leaves out of a module's own go.sum some that
// the module needs outside it (GOWORK=off), which go mod tidy then adds.
func (t Tidy) sync(ctx context.Context, work, gowork string, modules []module) ([]string, error) {
	switch {
	case t.DryRun:
		t.say("tidy: go work sync, then GOWORK=off go mod tidy in each module whose go.mod it changes\n")
		return nil, nil
	case t.Check:
		return t.syncCopy(ctx, work, modules)
	}
	names := listSynced(work, modules)
	before, err := readFiles(t.Root, names)
	if err != nil {
		return nil, err
	}
	if out, err := t.runGo(ctx, filepath.Dir(gowork), gowork, "work", "sync"); err != nil {
		return nil, fmt.Errorf("%w\n%s", err, out)
	}
	after, err := readFiles(t.Root, names)
	if err != nil {
		return nil, err
	}
	for i, m := range modules {
		if bytes.Equal(before[i], after[i]) {
			continue
		}
		if out, err := t.runGo(ctx, filepath.Join(t.Root, filepath.FromSlash(m.dir)), "off", "mod", "tidy"); err != nil {
			return nil, fmt.Errorf("%s: %w\n%s", m.dir, err, out)
		}
	}
	return nil, nil
}

// syncCopy runs go work sync over a copy of the workspace at work, and reports each go.mod, and the go.work, that it
// changed there. The copy is removed when it returns, an interrupt included: ctx stops the go command.
func (t Tidy) syncCopy(ctx context.Context, work string, modules []module) ([]string, error) {
	temp, err := os.MkdirTemp("", "tidy-sync-")
	if err != nil {
		return nil, err
	}
	defer func() { _ = os.RemoveAll(temp) }()
	root, gowork, err := workspace.Resolve(temp, work)
	if err != nil {
		return nil, err
	}
	if err := t.mirror(root, work, modules); err != nil {
		return nil, err
	}
	if out, err := t.runGo(ctx, filepath.Dir(gowork), gowork, "work", "sync"); err != nil {
		return nil, fmt.Errorf("go work sync over a copy of the workspace: %w\n%s", err, out)
	}
	names := listSynced(work, modules)
	before, err := readFiles(t.Root, names)
	if err != nil {
		return nil, err
	}
	after, err := readFiles(root, names)
	if err != nil {
		return nil, err
	}
	var problems []string
	for i, name := range names {
		switch {
		case bytes.Equal(before[i], after[i]):
		case name == work:
			problems = append(problems, name+": go work sync would change it")
		default:
			lines, err := describeMove(name, before[i], after[i])
			if err != nil {
				return nil, err
			}
			problems = append(problems, name+": go work sync would require what the workspace builds:"+lines)
		}
	}
	return problems, nil
}

// listSynced names the files go work sync may rewrite (besides go.sum files): each module's go.mod, then the go.work.
func listSynced(work string, modules []module) []string {
	names := make([]string, 0, len(modules)+1)
	for _, m := range modules {
		names = append(names, path.Join(m.dir, "go.mod"))
	}
	return append(names, work)
}

// mirror copies under root, laid out as under t.Root, what go work sync reads of the workspace at work: go.work and
// go.work.sum, and the go.mod, go.sum and Go files of each folder go.work uses or a go.mod or go.work replaces a module
// with by a relative path. Like the go command it leaves out testdata, and folders whose names start with . or _. A
// relative replace outside the repository is refused, since the copy would find it beside itself.
func (t Tidy) mirror(root, work string, modules []module) error {
	var dirs []string
	for _, name := range listSynced(work, modules) {
		data, err := os.ReadFile(filepath.Join(t.Root, filepath.FromSlash(name)))
		if err != nil {
			return err
		}
		var replaces []*modfile.Replace
		if name == work {
			file, err := modfile.ParseWork(name, data, nil)
			if err != nil {
				return err
			}
			replaces = file.Replace
		} else {
			file, err := modfile.Parse(name, data, nil)
			if err != nil {
				return err
			}
			dirs, replaces = append(dirs, path.Dir(name)), file.Replace
		}
		for _, r := range replaces {
			if r.New.Version != "" || filepath.IsAbs(r.New.Path) { // a module version, or a folder found as it is
				continue
			}
			dir, err := workspace.FindFolder(name, r.New.Path)
			if err != nil {
				return fmt.Errorf("%s replaces %s: %w", name, r.Old.Path, err)
			}
			dirs = append(dirs, dir)
		}
	}
	for _, name := range []string{work, workspace.FormatWorkSum(work)} {
		from, to := filepath.Join(t.Root, filepath.FromSlash(name)), filepath.Join(root, filepath.FromSlash(name))
		if err := files.Copy(from, to); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	slices.Sort(dirs)
	for _, dir := range slices.Compact(dirs) {
		if err := copyGo(t.Root, root, dir); err != nil {
			return err
		}
	}
	return nil
}

// copyGo copies the go.mod, go.sum and Go files in dir (slash-separated, relative to from) and below it to the same
// place under to, leaving out the folders the go command does.
func copyGo(from, to, dir string) error {
	start := filepath.Join(from, filepath.FromSlash(dir))
	return filepath.WalkDir(start, func(file string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		name := entry.Name()
		if entry.IsDir() {
			if file != start && (name == "testdata" || strings.HasPrefix(name, ".") || strings.HasPrefix(name, "_")) {
				return filepath.SkipDir
			}
			return nil
		}
		if name != "go.mod" && name != "go.sum" && !strings.HasSuffix(name, ".go") {
			return nil
		}
		rel, err := filepath.Rel(from, file)
		if err != nil {
			return err
		}
		return files.Copy(file, filepath.Join(to, rel))
	})
}

// readFiles reads each of names (slash-separated, relative to root).
func readFiles(root string, names []string) ([][]byte, error) {
	contents := make([][]byte, len(names))
	for i, name := range names {
		data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(name)))
		if err != nil {
			return nil, err
		}
		contents[i] = data
	}
	return contents, nil
}

// describeMove lists, a line each, every requirement whose version differs between two versions of the go.mod called
// name.
func describeMove(name string, before, after []byte) (string, error) {
	was, err := parseRequires(name, before)
	if err != nil {
		return "", err
	}
	now, err := parseRequires(name, after)
	if err != nil {
		return "", err
	}
	paths := make([]string, 0, len(was)+len(now))
	for p := range was {
		paths = append(paths, p)
	}
	for p := range now {
		paths = append(paths, p)
	}
	slices.Sort(paths)
	var lines strings.Builder
	for _, p := range slices.Compact(paths) {
		if was[p] != now[p] {
			fmt.Fprintf(&lines, "\n\t%s %s => %s", p, cmp.Or(was[p], "none"), cmp.Or(now[p], "none"))
		}
	}
	if lines.Len() == 0 {
		return " its lines other than requires", nil
	}
	return lines.String(), nil
}

// parseRequires maps each module the go.mod data requires to its version.
func parseRequires(name string, data []byte) (map[string]string, error) {
	file, err := modfile.Parse(name, data, nil)
	if err != nil {
		return nil, err
	}
	versions := map[string]string{}
	for _, r := range file.Require {
		versions[r.Mod.Path] = r.Mod.Version
	}
	return versions, nil
}
