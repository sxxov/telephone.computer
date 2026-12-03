package workspace_test

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/workspace"
)

// A file is read when a pattern of some configuration's build matches its package, tests included: the server's Linux
// file and Linux-tagged test are, the core's iOS and !cgo files are not, nor a file in a folder the go command's
// patterns skip, tracked or not. A package of ours that a build or only its test links, and no pattern matches, is read
// by no check: one under testdata/, gen/ there too, one through a symlink named gen to a folder under testdata/, one
// through a symlink to a folder outside the repository, which the go command names by the symlink's path, and a module
// a go.mod replaces with a folder, under testdata/ or outside the modules. The linked package's own tests are not
// linked. Generated code in gen/, test data nothing links, and folders not judged are not reported. Each mark sits on a
// package clause.
func TestUnanalysed(t *testing.T) {
	t.Parallel()
	configurations := []workspace.Configuration{
		{Name: "host", Env: []string{"GOOS=darwin", "CGO_ENABLED=1"}},
		{Name: "linux", Env: []string{"GOOS=linux", "CGO_ENABLED=0"}, Modules: []string{"server"}},
	}
	fixture.Lint(t, filepath.Join("testdata", "unbuilt"), driver.SlashMark, nil,
		func(dir string) ([]baselines.Finding, error) {
			// server/gen's files stay where the server links them, through a symlink to a folder under testdata/
			linked, moved := filepath.Join(dir, "server", "gen"), filepath.Join(dir, "server", "testdata", "sneak")
			if err := os.Rename(linked, moved); err != nil {
				return nil, err
			}
			if err := os.Symlink(filepath.Join("testdata", "sneak"), linked); err != nil {
				return nil, err
			}
			// server/out's stay where the server links them, through a symlink to a folder outside the repository
			linked, moved = filepath.Join(dir, "server", "out"), filepath.Join(t.TempDir(), "out")
			if err := os.Rename(linked, moved); err != nil {
				return nil, err
			}
			if err := os.Symlink(moved, linked); err != nil {
				return nil, err
			}
			fixture.CreateRepo(t, dir).RunGit("add", "--all", "--", ".", ":(exclude)server/new_ios.go")
			unread, err := workspace.ListUnanalysedPackages(t.Context(), fixture.PrepareListed(t, dir), configurations, "core", "server")
			return collectFindings(unread), err
		})
}

// A module go work vendor copies under vendor/ is linked from the repository, where a patch to it is code of ours that
// no check reads: its packages are neither one of go.work's modules nor replaced.
func TestUnanalysedVendor(t *testing.T) {
	t.Parallel()
	fixture.Lint(t, filepath.Join("testdata", "vendored"), driver.SlashMark, nil,
		func(dir string) ([]baselines.Finding, error) {
			fixture.CreateRepo(t, dir).RunGit("add", "--all")
			unread, err := workspace.ListUnanalysedPackages(t.Context(), fixture.PrepareListed(t, dir), nil, "core")
			return collectFindings(unread), err
		})
}

// A module a go.mod replaces with a folder outside the repository is linked from code no check reads, though its
// folder is outside the root; it is reported by its path from the root.
func TestUnanalysedReplacedOutsideTheRoot(t *testing.T) {
	t.Parallel()
	parent, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	fixture.Write(t, parent, map[string]string{
		"repo/go.work":      "go 1.27.0\n\nuse ./core\n",
		"repo/core/go.mod":  "module telephone.computer/core\n\ngo 1.27.0\n\nrequire example.com/out v0.0.0\n\nreplace example.com/out => ../../out\n",
		"repo/core/core.go": "package core\n\nimport _ \"example.com/out\"\n",
		"out/go.mod":        "module example.com/out\n\ngo 1.27.0\n",
		"out/out.go":        "// Package out is outside the repository.\npackage out\n",
	})
	root := filepath.Join(parent, "repo")
	fixture.CreateRepo(t, root).RunGit("add", "--all")
	unread, err := workspace.ListUnanalysedPackages(t.Context(), fixture.PrepareListed(t, root), nil, "core")
	if want := []workspace.UnreadPackageFile{{File: "../out/out.go", Line: 2, Linked: true}}; err != nil || !slices.Equal(unread, want) {
		t.Fatalf("ListUnanalysedPackages = %v, %v; want %v", unread, err, want)
	}
}

// A module a go.mod replaces with its patched copy in scope.PatchesApplied is upstream's code, which check:gen holds to
// upstream and the patches we carry, so no check is to read it; the same module replaced from elsewhere in the root is
// reported.
func TestUnanalysedLeavesPatchedCopiesOut(t *testing.T) {
	t.Parallel()
	for name, test := range map[string]struct {
		folder string
		want   []workspace.UnreadPackageFile
	}{
		"a patched copy is not reported": {folder: "third_party/gen/upstream"},
		"a copy outside it is":           {folder: "third_party/upstream", want: []workspace.UnreadPackageFile{{File: "third_party/upstream/upstream.go", Line: 2, Linked: true}}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			root, err := filepath.EvalSymlinks(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			fixture.Write(t, root, map[string]string{
				"go.work":                    "go 1.27.0\n\nuse ./core\n",
				"core/go.mod":                "module telephone.computer/core\n\ngo 1.27.0\n\nrequire example.com/upstream v0.0.0\n\nreplace example.com/upstream => ../" + test.folder + "\n",
				"core/core.go":               "package core\n\nimport _ \"example.com/upstream\"\n",
				test.folder + "/go.mod":      "module example.com/upstream\n\ngo 1.27.0\n",
				test.folder + "/upstream.go": "// Package upstream is upstream's.\npackage upstream\n",
			})
			fixture.CreateRepo(t, root).RunGit("add", "--all")
			unread, err := workspace.ListUnanalysedPackages(t.Context(), fixture.PrepareListed(t, root), nil, "core")
			if err != nil || !slices.Equal(unread, test.want) {
				t.Fatalf("ListUnanalysedPackages = %v, %v; want %v", unread, err, test.want)
			}
		})
	}
}

// A file only the recorder build compiles, such as a network's tap, is read by the checks' builds
// (workspace.Configurations), and by no other: the host's build alone leaves it unbuilt.
func TestTheRecorderBuildReadsWhatOnlyItCompiles(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{
		"go.work":                       "go 1.27.0\n\nuse ./core\n",
		"core/go.mod":                   "module telephone.computer/core\n\ngo 1.27.0\n",
		"core/core.go":                  "package core\n",
		"core/networks/tapped/tap.go":   "//go:build recorder\n\npackage tapped\n",
		"core/networks/tapped/other.go": "//go:build recorder && !recorder\n\npackage tapped\n",
	})
	fixture.CreateRepo(t, root).RunGit("add", "--all")
	for _, tc := range []struct {
		builds []workspace.Configuration
		want   []workspace.UnreadPackageFile
	}{
		{workspace.Configurations, []workspace.UnreadPackageFile{{File: "core/networks/tapped/other.go", Line: 3}}},
		{[]workspace.Configuration{workspace.Host}, []workspace.UnreadPackageFile{
			{File: "core/networks/tapped/other.go", Line: 3}, {File: "core/networks/tapped/tap.go", Line: 3},
		}},
	} {
		unread, err := workspace.ListUnanalysedPackages(t.Context(), root, tc.builds, "core")
		if slices.SortFunc(unread, func(a, b workspace.UnreadPackageFile) int { return strings.Compare(a.File, b.File) }); err != nil ||
			!slices.Equal(unread, tc.want) {
			t.Errorf("Unanalysed in %d builds = %v, %v; want %v", len(tc.builds), unread, err, tc.want)
		}
	}
}

// collectFindings returns the files ListUnanalysedPackages reports, each at its package clause: "linked", or "unbuilt".
func collectFindings(unread []workspace.UnreadPackageFile) []baselines.Finding {
	var found []baselines.Finding
	for _, file := range unread {
		message := "unbuilt"
		if file.Linked {
			message = "linked"
		}
		found = append(found, baselines.Finding{Pos: file.File + ":" + strconv.Itoa(file.Line), Message: message})
	}
	return found
}

// ListPackages fails on a package go list cannot load, naming it, as check:licence and tidy rely on.
func TestListPackagesFailsOnAnUnloadablePackage(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{
		"go.mod":  "module example.test/broken\n\ngo 1.27.0\n",
		"main.go": "package broken\n\nimport _ \"example.test/broken/missing\"\n",
	})
	if packages, err := workspace.ListPackages(t.Context(), dir, driver.MakeFixtureEnv(), false, "."); err == nil ||
		!strings.Contains(err.Error(), "example.test/broken/missing") {
		t.Fatalf("ListPackages = %v, %v; want an error naming the missing package", packages, err)
	}
}

// ListMatchedPackages returns the packages the patterns match, and not those they link, each with its test files in
// this build: a test file for another GOOS, one whose constraint fails, a folder go list skips and a nested module are
// left out, and a package that does not load is still listed.
func TestListMatchedPackages(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{
		"go.mod":                    "module example.test/m\n\ngo 1.27.0\n",
		"a/a.go":                    "package a\n",
		"a/a_test.go":               "package a\n",
		"a/x_test.go":               "package a_test\n",
		"a/never_test.go":           "//go:build never\n\npackage a\n",
		"b/b.go":                    "package b\n\nimport _ \"example.test/m/a\"\n",
		"broken/broken.go":          "package broken\n\nimport _ \"example.test/m/missing\"\n",
		"broken/broken_test.go":     "package broken\n",
		"testdata/t/t_test.go":      "package t\n",
		"_hidden/h_test.go":         "package h\n",
		"nested/go.mod":             "module example.test/nested\n\ngo 1.27.0\n",
		"nested/n_test.go":          "package n\n",
		"a/ignored_windows_test.go": "package a\n",
	})
	packages, err := workspace.ListMatchedPackages(t.Context(), dir, driver.MakeFixtureEnv(), "./...")
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, pkg := range packages {
		got = append(got, fmt.Sprintf("%s in %s: %v %v", pkg.ImportPath, filepath.Base(pkg.Dir), pkg.TestGoFiles,
			pkg.XTestGoFiles))
	}
	want := []string{
		"example.test/m/a in a: [a_test.go] [x_test.go]",
		"example.test/m/b in b: [] []",
		"example.test/m/broken in broken: [broken_test.go] []",
	}
	if !slices.Equal(got, want) {
		t.Errorf("ListMatchedPackages(./...) =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if packages, err := workspace.ListMatchedPackages(t.Context(), dir, driver.MakeFixtureEnv(), "./b"); err != nil ||
		len(packages) != 1 || packages[0].ImportPath != "example.test/m/b" {
		t.Errorf("ListMatchedPackages(./b) = %v, %v; want b alone, not the a it links", packages, err)
	}
}

// ListPackages returns the build's import graph, and with tests also what the tests link.
func TestListPackages(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		tests bool
		links bool // whether example.test/graph/only, which only graph's test imports, is listed
	}{{tests: false, links: false}, {tests: true, links: true}} {
		packages, err := workspace.ListPackages(t.Context(), fixture.PrepareListed(t, filepath.Join("testdata", "graph")),
			driver.MakeFixtureEnv("-mod=mod"), tc.tests, ".")
		if err != nil {
			t.Fatal(err)
		}
		listed := slices.ContainsFunc(packages, func(pkg workspace.Package) bool {
			return pkg.ImportPath == "example.test/graph/only" && pkg.Module != nil && pkg.Module.Path == "example.test/graph"
		})
		if listed != tc.links {
			t.Errorf("tests=%v: example.test/graph/only listed %v, want %v (%v)", tc.tests, listed, tc.links, packages)
		}
	}
}
