package workspace

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"go/parser"
	"go/token"
	"io"
	"path/filepath"
	"slices"
	"strings"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/scope"
)

// Package is one package of a build, as `go list -json` reports it. A package of the standard library has no Module.
type Package struct {
	ImportPath   string
	Module       *struct{ Path string }
	CgoFiles     []string
	SysoFiles    []string
	SwigFiles    []string
	SwigCXXFiles []string
}

// PackageFields are Package's fields, as ListPackageArgs takes them.
const PackageFields = "ImportPath,Module,CgoFiles,SysoFiles,SwigFiles,SwigCXXFiles"

// ListPackageArgs returns the go command's arguments that list every package a build of patterns links, its exact
// import graph for the target in the environment, with the packages their tests link when tests is set. It prints the
// fields named, comma-separated, of each package as a JSON object. go list fails on a package it cannot load, unless
// keepBroken is set (-e): then it lists that package among the others, with what it could read of it.
func ListPackageArgs(fields string, tests, keepBroken bool, patterns ...string) []string {
	args := []string{"list", "-deps", "-json=" + fields}
	if keepBroken {
		args = append(args, "-e")
	}
	if tests {
		args = append(args, "-test")
	}
	return append(args, patterns...)
}

// ListPackages runs `go list` in dir with env added to the environment, and returns the packages a build of patterns
// links, with those their tests link when tests is set. It fails, as go list does, on a package that cannot be loaded.
func ListPackages(ctx context.Context, dir string, env []string, tests bool, patterns ...string) ([]Package, error) {
	return runGoList[Package](ctx, dir, env, ListPackageArgs(PackageFields, tests, false, patterns...)...)
}

// MatchedPackage is a package that a pattern matches, as `go list -json` reports it: its import path, its folder, and
// the names of its test files in that folder, those of its own package and those of its external test package.
type MatchedPackage struct {
	ImportPath, Dir           string
	TestGoFiles, XTestGoFiles []string
}

// ListMatchedPackages runs `go list` in dir with env added to the environment, and returns the packages patterns match,
// each with the test files go test would compile in that build: go list's folder rules, file names, build constraints
// and module boundaries, applied once. A package that does not load is listed with what go list could read of it.
func ListMatchedPackages(ctx context.Context, dir string, env []string, patterns ...string) ([]MatchedPackage, error) {
	packages, err := runGoList[listed](ctx, dir, env, ListPackageArgs(listedFields, false, true, patterns...)...)
	if err != nil {
		return nil, err
	}
	var tested []MatchedPackage
	for _, pkg := range packages {
		if !pkg.DepOnly {
			tested = append(tested, pkg.MatchedPackage)
		}
	}
	return tested, nil
}

// UnreadPackageFile is a Go file of ours that no lint or analyzer reads.
type UnreadPackageFile struct {
	// File is slash-separated and relative to the root; Line is its package clause's.
	File string
	Line int
	// Linked is set when a build links the file from a package of ours that no pattern matches: one under testdata/ or
	// vendor/, reached through a symlink, or in a module a go.mod replaces with a folder; otherwise no build compiles
	// it. A file outside the root, in a folder a module is replaced with, is named from the root, by a path up.
	Linked bool
}

// ListUnanalysedPackages returns the Go files of ours that the builds of configurations, over the root go.work's
// modules, leave unread: the hand-written ones in folders that no build compiles, tests included, and any that a build
// or its tests link from a package of ours no pattern matches, gen/ or not, but for the patched copies of upstream
// modules (scope.PatchesApplied), which are upstream's code. Generated code in gen/ (scope.IsInGen), which check:gen
// holds to its generators, is not hand-written; the go command builds nothing under testdata/ that no package links.
func ListUnanalysedPackages(ctx context.Context, root string, configurations []Configuration, folders ...string) ([]UnreadPackageFile, error) {
	dir, gowork, err := Resolve(root, Default)
	if err != nil {
		return nil, err
	}
	modules, err := ListModules(dir)
	if err != nil {
		return nil, err
	}
	compiled, linked := map[string]bool{}, map[string]bool{}
	for _, build := range ListBuilds(configurations, ListPatterns(modules), FormatEnv(gowork)) {
		// A package that does not load is the lint's to report, at its position; its files are still the build's.
		packages, err := runGoList[listed](ctx, dir, build.Env, ListPackageArgs(listedFields, true, true, build.Patterns...)...)
		if err != nil {
			return nil, build.Wrap(err)
		}
		for _, pkg := range packages {
			switch {
			case !pkg.DepOnly: // a pattern matches it, so the checks read all its files
				for _, name := range slices.Concat(pkg.GoFiles, pkg.CgoFiles, pkg.TestGoFiles, pkg.XTestGoFiles) {
					compiled[filepath.Join(pkg.Dir, name)] = true
				}
			case pkg.isOurs(dir): // linked without its tests, and read by no check
				for _, name := range slices.Concat(pkg.GoFiles, pkg.CgoFiles) {
					linked[filepath.Join(pkg.Dir, name)] = true
				}
			}
		}
	}
	var unread []UnreadPackageFile
	for path := range linked {
		rel, err := filepath.Rel(dir, path)
		if file := filepath.ToSlash(rel); err == nil && !compiled[path] && !scope.IsWithin(file, scope.PatchesApplied) {
			unread = append(unread, UnreadPackageFile{File: file, Line: parsePackageLine(path), Linked: true})
		}
	}
	pathspecs := []string{git.NoTestdata}
	for _, folder := range folders {
		pathspecs = append(pathspecs, ":(glob)"+folder+"/**/*.go")
	}
	written, err := git.ListFiles(dir, pathspecs...)
	if err != nil {
		return nil, err
	}
	for _, file := range written {
		path := filepath.Join(dir, filepath.FromSlash(file))
		if !compiled[path] && !linked[path] && !scope.IsInGen(file) {
			unread = append(unread, UnreadPackageFile{File: file, Line: parsePackageLine(path)})
		}
	}
	slices.SortFunc(unread, func(a, b UnreadPackageFile) int { return strings.Compare(a.File, b.File) })
	return unread, nil
}

// listed is what ListUnanalysedPackages and ListMatchedPackages read of a package `go list -deps` reports: a matched
// package's view, then the rest. DepOnly is set on a package the build links that no pattern matches; Module.Replace
// on one of a module a go.mod or go.work replaces, with no Version when it replaces it with a folder.
type listed struct {
	MatchedPackage
	DepOnly bool
	Module  *struct {
		Replace *struct{ Version string }
	}
	GoFiles, CgoFiles []string
}

// isOurs reports whether the package is code we hold as our own, which a check must read. Its folder is inside the
// repository's root: go.work's modules, testdata/, vendor/ and a folder a module is replaced with there all are, and so
// is a symlink to a folder outside it, since go list names a package by the path it reached it through. Or it is in a
// module replaced with a folder outside the root, which the repository builds as it would its own. The standard library
// and the module cache are outside. A patched copy of an upstream module (scope.PatchesApplied) is in the root, but the
// patches it carries are what is ours there, not upstream's code (proposal 0018); ListUnanalysedPackages leaves it out.
func (p listed) isOurs(root string) bool {
	return scope.IsWithin(filepath.ToSlash(p.Dir), filepath.ToSlash(root)) ||
		p.Module != nil && p.Module.Replace != nil && p.Module.Replace.Version == ""
}

// listedFields are listed's fields, as ListPackageArgs takes them.
const listedFields = "ImportPath,Dir,DepOnly,Module,GoFiles,CgoFiles,TestGoFiles,XTestGoFiles"

// parsePackageLine returns the line of the package clause of the Go file at path, or 1 when none can be read.
func parsePackageLine(path string) int {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, path, nil, parser.PackageClauseOnly)
	if err != nil {
		return 1
	}
	return fset.Position(file.Package).Line
}

// runGoList runs the go command with args in dir, env added to the environment, and decodes each JSON object it prints
// into a T, as `go list -json` prints one per package.
func runGoList[T any](ctx context.Context, dir string, env []string, args ...string) ([]T, error) {
	out, err := command.CaptureOutput(ctx, command.Spec{Dir: dir, Env: env}, "go", args...)
	if err != nil {
		return nil, err
	}
	var values []T
	for decoder := json.NewDecoder(bytes.NewReader(out)); ; {
		var value T
		if err := decoder.Decode(&value); errors.Is(err, io.EOF) {
			return values, nil
		} else if err != nil {
			return nil, fmt.Errorf("go list output: %w", err)
		}
		values = append(values, value)
	}
}
