// Package workspace reads go.work, so that every Go check covers exactly the workspace's modules and no task or
// program repeats their list.
package workspace

import (
	"cmp"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"golang.org/x/mod/modfile"

	"telephone.computer/tools/internal/scope"
)

// Default is the root's go.work: the v3 workspace, which a check covers unless it names another.
const Default = "go.work"

// ListModules returns the module folders the root's go.work uses, relative to root, slash-separated and without a
// leading "./".
func ListModules(root string) ([]string, error) { return ReadModules(root, Default) }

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

// FormatWorkSum names the go.work.sum file of the go.work file at work, as the go command does: beside it, ".work"
// replaced by ".work.sum". It keeps work's form, slash-separated or the OS's, relative or absolute.
func FormatWorkSum(work string) string { return strings.TrimSuffix(work, ".work") + ".work.sum" }

// FormatEnv returns the environment entry that makes the go command use the go.work file at gowork, or none when it is
// "off".
func FormatEnv(gowork string) string { return "GOWORK=" + gowork }

// ReadModules returns the module folders that the go.work file at work (slash-separated, relative to root; Default when
// empty) uses, relative to root as ListModules returns them.
func ReadModules(root, work string) ([]string, error) {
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
		dir, err := FindFolder(work, use.Path)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", file, err)
		}
		modules = append(modules, dir)
	}
	if len(modules) == 0 {
		return nil, fmt.Errorf("%s uses no module", file)
	}
	return modules, nil
}

// FindFolder returns the folder that rel names in the go.mod or go.work file at file (slash-separated, relative to the
// root), relative to the root as ListModules returns them: rel joined to file's folder. It refuses an absolute rel, and
// one outside the root, which a copy of the repository would find beside itself.
func FindFolder(file, rel string) (string, error) {
	slashed := filepath.ToSlash(rel)
	dir := path.Join(path.Dir(file), slashed)
	if path.IsAbs(slashed) || scope.IsWithin(dir, "..") {
		return "", fmt.Errorf("%s is outside the repository", rel)
	}
	return dir, nil
}

// ListPatterns returns one package pattern per module, such as ./core/..., for go list, go vet and golangci-lint. The
// workspace root holds no module, so ./... does not work there.
func ListPatterns(modules []string) []string {
	patterns := make([]string, len(modules))
	for i, module := range modules {
		patterns[i] = "./" + module + "/..."
	}
	return patterns
}

// A Configuration is one build of the workspace: the environment it adds to the go command's, the build tags it adds,
// and the modules it covers.
type Configuration struct {
	Name string
	Env  []string
	// Tags are the build tags it adds to those its GOFLAGS already sets, such as mise's sqlite_fts5.
	Tags []string
	// Modules are the module folders it covers, as ListModules returns them; nil covers every module.
	Modules []string
}

// Host is the host's build, with the host's cgo, over every module.
var Host = Configuration{Name: "host"}

// Server is the server's build as it ships (server/Dockerfile): Linux on amd64 with cgo off, over the server and the
// shared module it links.
var Server = Configuration{
	Name: "server", Env: []string{"GOOS=linux", "GOARCH=amd64", "CGO_ENABLED=0"}, Modules: []string{"server", "shared"},
}

// Recorder is the recorder build (RFC 9.2) over the core: the host's, with the recorder tag, which only the dev
// client's recording build sets. It alone compiles a network's recorder tap, so the checks read the taps through it.
var Recorder = Configuration{Name: "recorder", Tags: []string{scope.RecorderTag}, Modules: []string{"core"}}

// Replay is the replay build (RFC 9.2, step 6) over the core: the host's, with the replay tag, which only the apps'
// journey builds set. It alone compiles the core that links a replay account to the player, so the checks read and
// test that core through it.
var Replay = Configuration{Name: "replay", Tags: []string{scope.ReplayTag}, Modules: []string{"core"}}

// Configurations are the builds check:lint and check:analyzers load, so that every file a product builds is checked as
// it is built: Host, Server, Recorder and Replay. A file no configuration builds is analysed by nothing, which
// check:analyzers refuses.
var Configurations = []Configuration{Host, Server, Recorder, Replay}

// Tested are the builds check:test runs the tests of: those this machine runs, Host, Recorder and Replay. The server's
// Linux build is tested as the host's.
var Tested = []Configuration{Host, Recorder, Replay}

// Select returns the paths among paths, module folders or package patterns such as ./server/..., that lie in c's
// modules, in their order: all of them when c covers every module.
func (c Configuration) Select(paths []string) []string {
	if c.Modules == nil {
		return paths
	}
	var selected []string
	for _, p := range paths {
		if scope.IsWithin(strings.TrimPrefix(p, "./"), c.Modules...) {
			selected = append(selected, p)
		}
	}
	return selected
}

// A Build is one configuration's run over some paths: its name, the go command's environment, and the paths in the
// configuration's modules.
type Build struct {
	Name     string
	Env      []string
	Patterns []string
}

// ListBuilds returns the build of each configuration over the paths in its modules (Select), its environment after env,
// skipping a configuration that selects none of them. No configurations is the host's build alone. A configuration's
// tags join the build tags of the GOFLAGS the build would see otherwise: the last in env and its environment, or else
// the process's.
func ListBuilds(configurations []Configuration, paths []string, env ...string) []Build {
	if configurations == nil {
		configurations = []Configuration{Host}
	}
	var builds []Build
	for _, c := range configurations {
		if selected := c.Select(paths); len(selected) > 0 {
			buildEnv := slices.Concat(env, c.Env)
			if len(c.Tags) > 0 {
				goflags := os.Getenv("GOFLAGS")
				if set := (Configuration{Env: buildEnv}).ReadEnv("GOFLAGS"); set != "" {
					goflags = set
				}
				buildEnv = append(buildEnv, "GOFLAGS="+addTags(goflags, c.Tags))
			}
			builds = append(builds, Build{Name: c.Name, Env: buildEnv, Patterns: selected})
		}
	}
	return builds
}

// addTags returns goflags with tags added to its build tags, where its -tags flag is, or at its end when it has none;
// its other flags stay as they are.
func addTags(goflags string, tags []string) string {
	var flags, all []string
	at := -1
	for _, flag := range strings.Fields(goflags) {
		name, value, _ := strings.Cut(strings.TrimLeft(flag, "-"), "=")
		if !strings.HasPrefix(flag, "-") || name != "tags" {
			flags = append(flags, flag)
			continue
		}
		all = append(all, strings.FieldsFunc(value, func(r rune) bool { return r == ',' })...)
		if at < 0 {
			at = len(flags)
			flags = append(flags, "")
		}
	}
	for _, tag := range tags {
		if !slices.Contains(all, tag) {
			all = append(all, tag)
		}
	}
	if at < 0 {
		at = len(flags)
		flags = append(flags, "")
	}
	flags[at] = "-tags=" + strings.Join(all, ",")
	return strings.Join(flags, " ")
}

// Wrap names the build in an error its run returned.
func (b Build) Wrap(err error) error { return fmt.Errorf("the %s build: %w", b.Name, err) }

// ReadEnv returns the value c's environment gives key, or "" when it gives none.
func (c Configuration) ReadEnv(key string) string {
	for _, entry := range slices.Backward(c.Env) {
		if k, value, _ := strings.Cut(entry, "="); k == key {
			return value
		}
	}
	return ""
}

// Extend returns c with env's entries in its environment, each in place of the entry for its key.
func (c Configuration) Extend(env ...string) Configuration {
	out := c
	out.Env = slices.Clone(c.Env)
	for _, entry := range env {
		key, _, _ := strings.Cut(entry, "=")
		if i := slices.IndexFunc(out.Env, func(e string) bool { return strings.HasPrefix(e, key+"=") }); i >= 0 {
			out.Env[i] = entry
		} else {
			out.Env = append(out.Env, entry)
		}
	}
	return out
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
			out = append(out, ListPatterns(modules)...)
		default:
			out = append(out, arg)
		}
	}
	return out
}
