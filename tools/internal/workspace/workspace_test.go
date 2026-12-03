package workspace_test

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/mod/modfile"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/internal/workspace"
)

func TestModules(t *testing.T) {
	cases := []struct {
		name, work string
		want       []string
		fails      bool
	}{
		{"a use block", "go 1.27.0\n\nuse (\n\t./core\n\t./server\n)\n", []string{"core", "server"}, false},
		{"single uses", "go 1.27.0\nuse ./shared\nuse tools/\n", []string{"shared", "tools"}, false},
		{"no module", "go 1.27.0\n", nil, true},
		{"outside the repository", "go 1.27.0\nuse ../elsewhere\n", nil, true},
		{"the repository's parent", "go 1.27.0\nuse ..\n", nil, true},
		{"a folder whose name starts with two dots", "go 1.27.0\nuse ./..x\n", []string{"..x"}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			fixture.Write(t, root, map[string]string{"go.work": tc.work})
			got, err := workspace.ListModules(root)
			if tc.fails {
				if err == nil {
					t.Fatalf("Modules = %v, want an error", got)
				}
				return
			}
			if err != nil || !slices.Equal(got, tc.want) {
				t.Fatalf("Modules = %v, %v; want %v", got, err, tc.want)
			}
		})
	}
}

// A go.work below the root gives its modules relative to the root.
func TestOf(t *testing.T) {
	root := t.TempDir()
	fixture.Write(t, root, map[string]string{"packages/go.work": "go 1.27.0\nuse ./client/runtime/go\n"})
	got, err := workspace.ReadModules(root, "packages/go.work")
	if want := []string{"packages/client/runtime/go"}; err != nil || !slices.Equal(got, want) {
		t.Fatalf("ReadModules = %v, %v; want %v", got, err, want)
	}
}

// FindFolder joins a folder a go.mod or go.work names to the file's own, and refuses one outside the repository.
func TestFolder(t *testing.T) {
	cases := []struct {
		file, rel, want string
		fails           bool
	}{
		{"go.work", "./core", "core", false},
		{"packages/go.work", "./client/runtime/go", "packages/client/runtime/go", false},
		{"core/go.mod", "../shared", "shared", false},
		{"go.work", "./..x", "..x", false},
		{"go.work", "..", "", true},
		{"go.work", "../elsewhere", "", true},
		{"core/go.mod", "../../elsewhere", "", true},
		{"go.work", "/abs/olute", "", true},
	}
	for _, tc := range cases {
		got, err := workspace.FindFolder(tc.file, tc.rel)
		if tc.fails {
			if err == nil || !strings.Contains(err.Error(), "outside the repository") {
				t.Errorf("FindFolder(%q, %q) = %q, %v; want an error outside the repository", tc.file, tc.rel, got, err)
			}
			continue
		}
		if err != nil || got != tc.want {
			t.Errorf("FindFolder(%q, %q) = %q, %v; want %q", tc.file, tc.rel, got, err, tc.want)
		}
	}
}

// Resolve sees a root reached through a symlink as the go command does, at its real path, and defaults to go.work.
func TestResolve(t *testing.T) {
	real, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(real, link); err != nil {
		t.Fatal(err)
	}
	for work, want := range map[string]string{"": "go.work", "packages/go.work": filepath.Join("packages", "go.work")} {
		dir, gowork, err := workspace.Resolve(link, work)
		if err != nil || dir != real || gowork != filepath.Join(real, want) {
			t.Errorf("Resolve(link, %q) = %s, %s, %v; want %s, %s", work, dir, gowork, err, real, filepath.Join(real, want))
		}
	}
	if got := workspace.FormatEnv("off"); got != "GOWORK=off" {
		t.Errorf("Env(off) = %s", got)
	}
}

// FormatWorkSum names the sum file beside a go.work as the go command does, in the form it was given.
func TestFormatWorkSumNamesTheSumBesideTheWorkFile(t *testing.T) {
	for work, want := range map[string]string{
		"go.work":                      "go.work.sum",
		"packages/go.work":             "packages/go.work.sum",
		filepath.Join("/r", "go.work"): filepath.Join("/r", "go.work.sum"),
		"other.work":                   "other.work.sum",
	} {
		if got := workspace.FormatWorkSum(work); got != want {
			t.Errorf("FormatWorkSum(%q) = %q, want %q", work, got, want)
		}
	}
}

func TestPatterns(t *testing.T) {
	got := workspace.ListPatterns([]string{"core", "tools"})
	if want := []string{"./core/...", "./tools/..."}; !slices.Equal(got, want) {
		t.Fatalf("Patterns = %v, want %v", got, want)
	}
}

func TestExpand(t *testing.T) {
	got := workspace.Expand([]string{"lint", "{patterns}", "--", "{modules}", "x{modules}"}, []string{"core", "tools"})
	want := []string{"lint", "./core/...", "./tools/...", "--", "core", "tools", "x{modules}"}
	if !slices.Equal(got, want) {
		t.Fatalf("Expand = %v, want %v", got, want)
	}
}

// A configuration's environment answers by key, the later entry winning, and Extend replaces an entry in place.
func TestEnv(t *testing.T) {
	t.Parallel()
	c := workspace.Configuration{Env: []string{"GOOS=linux", "CGO_ENABLED=0", "GOOS=ios"}}
	if got := c.ReadEnv("GOOS"); got != "ios" {
		t.Errorf("Getenv(GOOS) = %q, want ios", got)
	}
	if got := c.ReadEnv("GOARCH"); got != "" {
		t.Errorf("Getenv(GOARCH) = %q, want none", got)
	}
	server := workspace.Configuration{Env: []string{"GOOS=linux", "GOARCH=amd64", "CGO_ENABLED=0"}}
	got := server.Extend("GOARCH=arm64", "GOFLAGS=-mod=mod").Env
	if want := []string{"GOOS=linux", "GOARCH=arm64", "CGO_ENABLED=0", "GOFLAGS=-mod=mod"}; !slices.Equal(got, want) {
		t.Errorf("Extend = %v, want %v", got, want)
	}
	if server.Env[1] != "GOARCH=amd64" {
		t.Errorf("With changed the configuration it was called on: %v", server.Env)
	}
}

// A configuration selects the module folders and patterns inside its modules, element by element.
func TestSelect(t *testing.T) {
	linux := workspace.Configuration{Modules: []string{"server", "shared"}}
	paths := []string{"core", "./server/...", "./serverx/...", "shared", "./shared/limits", "./..."}
	if got, want := linux.Select(paths), []string{"./server/...", "shared", "./shared/limits"}; !slices.Equal(got, want) {
		t.Errorf("Select = %v, want %v", got, want)
	}
	if got := (workspace.Configuration{}).Select(paths); !slices.Equal(got, paths) {
		t.Errorf("Select over every module = %v, want %v", got, paths)
	}
}

// Each configuration builds over the paths in its modules, in env and then its own environment; one that selects none
// is skipped. No configurations is the host's build.
func TestBuilds(t *testing.T) {
	t.Parallel()
	configurations := []workspace.Configuration{
		{Name: "host"},
		{Name: "linux", Env: []string{"GOOS=linux"}, Modules: []string{"server"}},
		{Name: "phone", Env: []string{"GOOS=ios"}, Modules: []string{"ios"}},
	}
	got := workspace.ListBuilds(configurations, []string{"./core/...", "./server/..."}, "GOWORK=off")
	want := []workspace.Build{
		{Name: "host", Env: []string{"GOWORK=off"}, Patterns: []string{"./core/...", "./server/..."}},
		{Name: "linux", Env: []string{"GOWORK=off", "GOOS=linux"}, Patterns: []string{"./server/..."}},
	}
	if !slices.EqualFunc(got, want, func(a, b workspace.Build) bool {
		return a.Name == b.Name && slices.Equal(a.Env, b.Env) && slices.Equal(a.Patterns, b.Patterns)
	}) {
		t.Fatalf("ListBuilds = %v, want %v", got, want)
	}
	if err := got[1].Wrap(errors.New("no")); err.Error() != "the linux build: no" {
		t.Errorf("Wrap = %v", err)
	}
	if host := workspace.ListBuilds(nil, []string{"./core/..."}); len(host) != 1 || host[0].Name != workspace.Host.Name ||
		len(host[0].Env) != 0 || !slices.Equal(host[0].Patterns, []string{"./core/..."}) {
		t.Errorf("Builds with no configurations = %v, want the host's build alone", host)
	}
}

// A configuration's tags join the build tags of the GOFLAGS its build would see, where its -tags flag is or at the end,
// once each, and its other flags stay: the recorder build keeps mise's sqlite_fts5 and -trimpath. With no GOFLAGS in
// the build's environment, it is the process's.
func TestATaggedBuildAddsItsTagsToTheBuildsGOFLAGS(t *testing.T) {
	tagged := []workspace.Configuration{{Name: "tagged", Tags: []string{"recorder", "replay"}}}
	for goflags, want := range map[string]string{
		"-tags=sqlite_fts5 -trimpath":       "-tags=sqlite_fts5,recorder,replay -trimpath",
		"-trimpath":                         "-trimpath -tags=recorder,replay",
		"-mod=mod --tags=replay -tags=a,,b": "-mod=mod -tags=replay,a,b,recorder",
	} {
		builds := workspace.ListBuilds(tagged, []string{"./core/..."}, "GOFLAGS="+goflags)
		if got := builds[0].Env; !slices.Equal(got, []string{"GOFLAGS=" + goflags, "GOFLAGS=" + want}) {
			t.Errorf("over GOFLAGS %q, the build's environment is %q; want GOFLAGS %q last", goflags, got, want)
		}
	}
	t.Setenv("GOFLAGS", "-tags=sqlite_fts5")
	if got := workspace.ListBuilds(tagged, []string{"./core/..."})[0].Env; !slices.Equal(got, []string{
		"GOFLAGS=-tags=sqlite_fts5,recorder,replay",
	}) {
		t.Errorf("over the process's GOFLAGS, the build's environment is %q", got)
	}
}

// The repository's own go.work parses, and lists the modules the checks must cover. Each module's path is its folder
// under scope.Root, which every rule that judges product code by import path relies on: a module named otherwise, used
// from a folder inside the core, would hide its code from them all. It reads go.work and each go.mod from the
// repository's root (fixture.FindOutside).
func TestRepository(t *testing.T) {
	modules, err := workspace.ListModules(filepath.Dir(fixture.FindOutside(t, "go.work")))
	if err != nil {
		t.Fatal(err)
	}
	for _, module := range []string{"core", "evals", "server", "shared", "tools"} {
		if !slices.Contains(modules, module) {
			t.Errorf("go.work does not use %s: %v", module, modules)
		}
	}
	for _, module := range modules {
		data, err := os.ReadFile(fixture.FindOutside(t, module+"/go.mod"))
		if err != nil {
			t.Fatal(err)
		}
		if got, want := modfile.ModulePath(data), scope.Root+"/"+module; got != want {
			t.Errorf("go.work uses %s, whose module is %s; want %s", module, got, want)
		}
	}
	for _, c := range workspace.Configurations {
		for _, module := range c.Modules {
			if !slices.Contains(modules, module) {
				t.Errorf("configuration %s covers %s, which go.work does not use", c.Name, module)
			}
		}
	}
}
