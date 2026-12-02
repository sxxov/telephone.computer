package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/mod/modfile"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/files"
	"telephone.computer/tools/internal/scope"
)

// coreGoMod is the go.mod that requires each patched module, at the version its copy starts from, and replaces it
// with its copy (scope.Patches, RFC 5.3), which third_party/LICENSING.md records.
const coreGoMod = "core/go.mod"

// writePatchedModules writes the copy of each module scope.Patches carries patches for, rooted at dir, or in the tree
// when dir is empty: the module at core/go.mod's required version, with its patches applied in name order. It then
// fails when core/go.mod does not replace a patched module with its copy, or replaces a module with a folder in
// scope.PatchesApplied that no patch makes; that copy is not written, so check:gen shows it stale. A new module is its
// patches, then `mise run gen`, then the replace.
func writePatchedModules(dir string) error {
	carried, err := scope.ListCarriedPatches(".")
	if err != nil {
		return err
	}
	patches := map[string][]string{}
	for _, p := range carried {
		module := path.Dir(p)
		if module == "." {
			return fmt.Errorf("%s/%s is in no module's folder", scope.Patches, p)
		}
		patches[module] = append(patches[module], filepath.FromSlash(path.Join(scope.Patches, p)))
	}
	data, err := os.ReadFile(coreGoMod)
	if err != nil {
		return err
	}
	file, err := modfile.Parse(coreGoMod, data, nil)
	if err != nil {
		return err
	}
	for _, module := range slices.Sorted(maps.Keys(patches)) {
		i := slices.IndexFunc(file.Require, func(r *modfile.Require) bool { return r.Mod.Path == module })
		if i < 0 {
			return fmt.Errorf("%s carries patches to %s, which %s does not require", scope.Patches, module, coreGoMod)
		}
		version := module + "@" + file.Require[i].Mod.Version
		source, err := downloadVersion(version)
		if err != nil {
			return err
		}
		if err := patch(source, patches[module], filepath.Join(dir, scope.PatchesApplied, module)); err != nil {
			return fmt.Errorf("%s: %w", version, err)
		}
	}
	return checkReplaced(file, patches)
}

// checkReplaced fails unless file replaces each module patches names with its copy, and no other module with a folder
// in scope.PatchesApplied.
func checkReplaced(file *modfile.File, patches map[string][]string) error {
	var errs []error
	copies := map[string]bool{}
	for _, r := range file.Replace {
		to := path.Join(path.Dir(coreGoMod), r.New.Path)
		if r.New.Version != "" || !scope.IsWithin(to, scope.PatchesApplied) {
			continue
		}
		copies[r.Old.Path] = true
		if _, ok := patches[r.Old.Path]; !ok || to != path.Join(scope.PatchesApplied, r.Old.Path) {
			errs = append(errs, fmt.Errorf("%s replaces %s with %s, which no patch in %s/%s makes", coreGoMod,
				r.Old.Path, r.New.Path, scope.Patches, r.Old.Path))
		}
	}
	for _, module := range slices.Sorted(maps.Keys(patches)) {
		if !copies[module] {
			errs = append(errs, fmt.Errorf("%s carries patches to %s: add `replace %s => ../%s/%s` to %s",
				scope.Patches, module, module, scope.PatchesApplied, module, coreGoMod))
		}
	}
	return errors.Join(errs...)
}

// downloadVersion returns the folder of the module version in Go's module cache, which downloads it if it must, from
// the module proxy, checked against the checksum database (GOSUMDB), since a go.sum keeps no sum of a replaced module.
func downloadVersion(version string) (string, error) {
	out, err := command.CaptureOutput(context.Background(), command.Spec{Stderr: os.Stderr}, "go", "mod", "download",
		"-json", version)
	if err != nil {
		return "", err
	}
	var module struct{ Dir string }
	if err := json.Unmarshal(out, &module); err != nil {
		return "", err
	}
	return module.Dir, nil
}

// patch replaces copied with the module in source, less its dotfiles, with each of patches applied in turn. A dotfile
// is upstream's own git, CI or editor setting, which in this repository would act on it: a .gitignore there would
// leave some of the copy untracked. A patch that does not apply exactly fails, and leaves copied as it was, so after a
// bump the workspace still builds on the old copy.
func patch(source string, patches []string, copied string) (err error) {
	work, err := os.MkdirTemp("", "generate-patched-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(work)) }()
	if err := copyTree(source, work); err != nil {
		return err
	}
	for _, p := range patches {
		abs, err := filepath.Abs(p)
		if err != nil {
			return err
		}
		// Outside any repository, git apply applies to the files in its folder, as patch does, but refuses fuzz.
		if err := command.Run(context.Background(), command.Spec{Dir: work}, "git", "apply", abs); err != nil {
			return fmt.Errorf("%s: %w", p, err)
		}
	}
	if err := os.RemoveAll(copied); err != nil {
		return err
	}
	return copyTree(work, copied)
}

// copyTree copies the files under from to the same paths under to, less every file and folder whose name starts
// with a dot.
func copyTree(from, to string) error {
	return filepath.WalkDir(from, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(from, p)
		if err != nil || rel == "." {
			return err
		}
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		return files.Copy(p, filepath.Join(to, rel))
	})
}
