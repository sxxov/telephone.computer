package tasks_test

import (
	"fmt"
	"maps"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"golang.org/x/mod/modfile"
	"golang.org/x/tools/go/packages"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/workspace"
)

// packagePathPattern finds a Swift package's local dependency in its Package.swift: .package(path: "../CoreClient").
var packagePathPattern = regexp.MustCompile(`\.package\(\s*path:\s*"([^"]+)"`)

// workspaceTool is the package whose importer reads go.work's packages, as the analyzers, the audit and tidy do.
const workspaceTool = "telephone.computer/tools/internal/workspace"

// reuseProgram is the wrapper every check task runs through. Its own code is no input of a task: it decides the key,
// not the answer, and the key holds reuse's executable itself.
const reuseProgram = "./tools/cmd/reuse"

// readsOf is what the inputs rule can see each check task, or each part of one, read: each a file from the
// repository's root.
type readsOf map[unit][]string

// tree is a repository as the inputs rule reads it: its root, its files as git lists them (tracked, and untracked
// ones it does not ignore: the files reuse keys), [vars], and its tasks.
type tree struct {
	root  string
	files []string
	vars  map[string]string
	tasks map[string]mise.Task
}

// listReads returns what each check task reads, as far as its run line shows it:
//   - mise.toml, which defines it and pins the toolchains;
//   - each Go program it runs (go run) but reuse, with every package of the repository it imports (go list -deps), their
//     modules' go.mod and go.sum, and go.work;
//   - when a program reads go.work's packages (go vet, go test, {patterns} or {modules}, or a tool that imports
//     tools/internal/workspace), every file of each module go.work uses, and of each folder a go.mod replaces a
//     module with;
//   - each Swift package it builds (xcodebuild in its folder, naming no project, or swift test --package-path), with
//     the packages its Package.swift names by path;
//   - each folder or file a word of its run line names, as gradle -p android and swift format ios do, and each file a
//     glob there matches, as ktlint's does, but for the folder XcodeGen writes a project into (--project);
//   - for a task it runs (mise run), that task's sources;
//   - for each XcodeGen spec it generates a project from (xcodegen --spec), the specs it includes.
//
// A task with parts (tools/cmd/reuse -part) reads all that in each part, and each part reads the package of each test
// target it names (-only-testing), as the spec's scheme places it, with what it depends on.
func listReads(tr tree) (readsOf, error) {
	runs := map[string][]string{}
	var programs []string
	for name, task := range tr.tasks {
		if !strings.HasPrefix(name, "check:") {
			continue
		}
		for _, words := range listWords(tr, task) {
			for i := range len(words) - 2 {
				if words[i] == "go" && words[i+1] == "run" {
					pkg := formatProgram(tr.root, task.Dir, words[i+2])
					if pkg == reuseProgram {
						continue
					}
					runs[name] = append(runs[name], pkg)
					programs = append(programs, pkg)
				}
			}
		}
	}
	loaded := map[string]*packages.Package{}
	if len(programs) > 0 {
		config := &packages.Config{Dir: tr.root, Mode: packages.NeedName | packages.NeedFiles |
			packages.NeedEmbedFiles | packages.NeedImports | packages.NeedDeps | packages.NeedModule}
		roots, err := packages.Load(config, slices.Compact(slices.Sorted(slices.Values(programs)))...)
		if err != nil {
			return nil, err
		}
		for _, pkg := range roots {
			if len(pkg.Errors) > 0 {
				return nil, fmt.Errorf("loading %s: %v", pkg.PkgPath, pkg.Errors)
			}
			loaded["./"+filepath.ToSlash(findRelativePath(tr.root, pkg.Dir))] = pkg
		}
	}
	reads := readsOf{}
	for name, task := range tr.tasks {
		if !strings.HasPrefix(name, "check:") {
			continue
		}
		files := map[string]bool{"mise.toml": true}
		wide := false
		// builds is whether it builds or runs an app's code, Gradle or Xcode, whose build files and tests read what
		// their strings name; a linter or a formatter reads their text alone.
		builds := false
		for _, pkg := range runs[name] {
			root, ok := loaded[pkg]
			if !ok {
				return nil, fmt.Errorf("task %s runs %s, which go list did not load", name, pkg)
			}
			packages.Visit([]*packages.Package{root}, nil, func(p *packages.Package) {
				wide = wide || p.PkgPath == workspaceTool
				for _, file := range slices.Concat(p.GoFiles, p.OtherFiles, p.EmbedFiles) {
					if rel := findRelativePath(tr.root, file); filepath.IsLocal(rel) {
						files[filepath.ToSlash(rel)] = true
					}
				}
				if p.Module != nil && p.Module.GoMod != "" {
					if rel := findRelativePath(tr.root, p.Module.GoMod); filepath.IsLocal(rel) {
						files[filepath.ToSlash(rel)] = true
						files[strings.TrimSuffix(filepath.ToSlash(rel), ".mod")+".sum"] = true
					}
				}
			})
			files["go.work"], files["go.work.sum"] = true, true
		}
		for _, words := range listWords(tr, task) {
			program := -1 // a word go run names, whose reads are its packages'
			written := -1 // a word naming where a program writes, which it does not read
			wide = wide || slices.Contains(words, "{patterns}") || slices.Contains(words, "{modules}") ||
				slices.Equal(words[:min(2, len(words))], []string{"go", "vet"}) ||
				slices.Equal(words[:min(2, len(words))], []string{"go", "test"})
			for i, word := range words {
				builds = builds || slices.Contains([]string{"gradle", "xcodebuild"}, word) ||
					word == "swift" && i+1 < len(words) && slices.Contains([]string{"test", "build"}, words[i+1])
				if i == program {
					addMatches(files, tr.files, dataRoots[formatProgram(tr.root, task.Dir, word)])
				} else if isProgramPosition(words, i) {
					addMatches(files, tr.files, dataRoots[filepath.Base(word)])
				}
				switch {
				case i == written:
				case word == "--project" && slices.Contains(words[:i], "xcodegen"):
					written = i + 1
				case word == "go" && i+2 < len(words) && words[i+1] == "run":
					program = i + 2
				case i == program:
				case word == "mise" && i+2 < len(words) && words[i+1] == "run":
					globs, err := mise.ResolveSources(tr.tasks[words[i+2]], tr.root)
					if err != nil {
						return nil, err
					}
					addMatches(files, tr.files, globs)
				case word == "xcodebuild" && task.Dir != "" && !slices.ContainsFunc(words[i:], func(word string) bool {
					return word == "-project" || word == "-workspace"
				}):
					// With no project or workspace named, xcodebuild builds the package in its folder.
					if err := addSwiftPackage(files, tr, findRelativePath(tr.root, task.Dir)); err != nil {
						return nil, err
					}
				case word == "--package-path" && i+1 < len(words):
					folder := findRelativePath(tr.root, resolveFrom(tr.root, task.Dir, words[i+1]))
					if err := addSwiftPackage(files, tr, folder); err != nil {
						return nil, err
					}
				case word == "--spec" && i+1 < len(words) && slices.Contains(words[:i], "xcodegen"):
					spec := filepath.ToSlash(findRelativePath(tr.root, resolveFrom(tr.root, task.Dir, words[i+1])))
					includes, _, err := readSpec(tr, spec)
					if err != nil {
						return nil, err
					}
					addMatches(files, tr.files, includes)
				default:
					addNamed(files, tr, task.Dir, word)
				}
			}
		}
		if wide {
			if err := addWorkspace(files, tr); err != nil {
				return nil, err
			}
		}
		tests := specTests{}
		for _, spec := range listSpecs(tr, task) {
			_, more, err := readSpec(tr, spec)
			if err != nil {
				return nil, err
			}
			maps.Copy(tests, more)
		}
		parts, err := listParts(task)
		if err != nil {
			return nil, err
		}
		units, err := listUnits(name, task)
		if err != nil {
			return nil, err
		}
		for i, u := range units {
			unitFiles := maps.Clone(files)
			if u.part != "" {
				if err := addPartReads(unitFiles, tr, tests, parts[i]); err != nil {
					return nil, fmt.Errorf("task %s: %w", name, err)
				}
			}
			if builds {
				if err := addNamedOutside(unitFiles, tr); err != nil {
					return nil, err
				}
			}
			reads[u] = slices.Sorted(maps.Keys(unitFiles))
		}
	}
	return reads, nil
}

// formatProgram returns the package go run names in a task's folder as a path from the root: ./tools/cmd/links.
func formatProgram(root, dir, word string) string {
	return "./" + filepath.ToSlash(findRelativePath(root, resolveFrom(root, dir, word)))
}

// dataRoots are what a program reads that neither its packages nor its run line's words show, as globs from the root:
// the files it walks or lists, or that its own configuration names. A program by its name, or a Go program by its
// package as go run names it.
var dataRoots = map[string][]string{
	// buf.yaml's module, and the deps buf.lock pins; tools/cmd/breaking reads them at the merge base too.
	"buf":                     {"buf.yaml", "buf.lock", "schema/**/*"},
	"./tools/cmd/breaking":    {"buf.yaml", "buf.lock", "schema/**/*"},
	"./tools/cmd/sensitivity": {"buf.yaml", "buf.lock", "schema/**/*"},
	// They list or walk the whole tree: a file anywhere can change their answer.
	"./tools/cmd/links":    {"**/*"},
	"./tools/cmd/binaries": {"**/*"},
	"./tools/cmd/recipes":  {"**/*"},
	"./tools/cmd/analyze":  {"**/*"},
	"./tools/cmd/generate": {"**/*"},
	// Its bans' roots.
	"./tools/cmd/suppressions": {"ios/**/*", "android/**/*"},
	// The audit's rules (lint.yml) and the carried patches it counts.
	"./tools/cmd/audit": {"lint.yml", "third_party/**/*"},
	// ios/.swiftlint.yml's included folders, from its own.
	"swiftlint":     {"ios/**/*"},
	"golangci-lint": {".golangci.yml"},
}

// listWords returns a task's commands' words with [vars] and {{config_root}} filled in, each word's quotes trimmed, as
// sh -c '...' quotes a command it runs.
func listWords(tr tree, task mise.Task) [][]string {
	var lines []string
	for _, script := range listScripts(task) {
		script = strings.ReplaceAll(renderTemplate(script, varsReference, tr.vars), "{{config_root}}", tr.root)
		lines = append(lines, script)
	}
	all := splitCommands(lines)
	for _, words := range all {
		for i, word := range words {
			words[i] = strings.Trim(word, `'"`)
		}
	}
	return all
}

// listRunWords returns every word of a task's commands, as listWords fills them in.
func listRunWords(tr tree, task mise.Task) []string { return slices.Concat(listWords(tr, task)...) }

// addNamed adds what word names from the task's folder, when it names something in the repository: every file under a
// folder, a file, or every file a glob matches. A glob that starts with ! leaves files out, and adds none.
func addNamed(files map[string]bool, tr tree, dir, word string) {
	if strings.HasPrefix(word, "!") || strings.HasPrefix(word, "-") || word == "" {
		return
	}
	word = strings.TrimSuffix(word, "/...")
	path := findRelativePath(tr.root, resolveFrom(tr.root, dir, word))
	if !filepath.IsLocal(path) || path == "." {
		return
	}
	path = filepath.ToSlash(path)
	if strings.ContainsAny(path, "*?[") {
		addMatches(files, tr.files, []string{path})
		return
	}
	addMatches(files, tr.files, []string{path, path + "/**/*"})
}

// outsidePathPattern finds a path a build file or a test names up out of its folder, as a string: "../../x/y".
var outsidePathPattern = regexp.MustCompile(`"((?:\.\./)+[^"\s]*)"`)

// buildExtensions are the files of an app build whose strings name files the build or its tests read: Gradle's build
// files, Kotlin and Java, Swift (a test reads from #filePath), and properties.
var buildExtensions = []string{".kts", ".gradle", ".kt", ".java", ".swift", ".properties"}

// addNamedOutside adds, for a task that builds an app, what each build file among files names up out of its folder (outsidePathPattern), and what
// the files it adds name in turn. A string's base is not in it: Gradle resolves one from the project's folder or the
// root project's, and a Swift test from #filePath, its own file. So each of the file, its folder and theirs up to the
// root is taken as the base, and every file or folder the path names from one of them counts. A path built at run
// time from parts, with no ../ in a string, is not seen: dataRoots holds what a tool reads that way.
func addNamedOutside(files map[string]bool, tr tree) error {
	scanned := map[string]bool{}
	for {
		var next []string
		for file := range files {
			if !scanned[file] && slices.Contains(buildExtensions, filepath.Ext(file)) {
				next = append(next, file)
			}
		}
		if len(next) == 0 {
			return nil
		}
		for _, file := range next {
			scanned[file] = true
			data, err := os.ReadFile(filepath.Join(tr.root, filepath.FromSlash(file)))
			if err != nil {
				return err
			}
			if path.Base(file) == "Package.swift" {
				// A package it depends on, which addSwiftPackage adds as a dependency, its tests left out.
				data = packagePathPattern.ReplaceAll(data, nil)
			}
			for _, m := range outsidePathPattern.FindAllStringSubmatch(string(data), -1) {
				for base := file; base != "."; base = path.Dir(base) {
					named := path.Clean(path.Join(base, m[1]))
					if named != "." && !strings.HasPrefix(named, "../") {
						addMatches(files, tr.files, []string{named, named + "/**/*"})
					}
				}
			}
		}
	}
}

// addSwiftPackage adds every file of the Swift package in folder, and of each package its Package.swift names by
// path, and theirs, but for those packages' tests (Tests/): building a package compiles its dependencies' targets, never
// their test targets, so a file only a dependency's test reads is no input.
func addSwiftPackage(files map[string]bool, tr tree, folder string) error {
	return addSwiftPackageFrom(files, tr, folder, map[string]bool{}, false)
}

// addSwiftPackageFrom adds the package in folder as addSwiftPackage does, its tests left out when it is a dependency;
// added holds the folders added so far, each with whether its tests were.
func addSwiftPackageFrom(files map[string]bool, tr tree, folder string, added map[string]bool, dependency bool) error {
	folder = filepath.ToSlash(filepath.Clean(folder))
	withTests, seen := added[folder]
	if seen && (withTests || dependency) {
		return nil
	}
	added[folder] = !dependency
	manifest, err := os.ReadFile(filepath.Join(tr.root, folder, "Package.swift"))
	if err != nil {
		return err
	}
	globs := []string{folder + "/**/*"}
	if dependency {
		globs = append(globs, "!"+folder+"/Tests/**/*")
	}
	addMatches(files, tr.files, globs)
	files[folder+"/Package.swift"] = true
	for _, m := range packagePathPattern.FindAllStringSubmatch(string(manifest), -1) {
		if err := addSwiftPackageFrom(files, tr, filepath.Join(folder, m[1]), added, true); err != nil {
			return err
		}
	}
	return nil
}

// addWorkspace adds every file of each module go.work uses, of each folder a go.mod or go.work replaces a module
// with, and go.work itself.
func addWorkspace(files map[string]bool, tr tree) error {
	modules, err := workspace.ListModules(tr.root)
	if err != nil {
		return err
	}
	files["go.work"], files["go.work.sum"] = true, true
	folders := slices.Clone(modules)
	for _, module := range modules {
		file := filepath.Join(tr.root, module, "go.mod")
		data, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		parsed, err := modfile.Parse(file, data, nil)
		if err != nil {
			return err
		}
		for _, replace := range parsed.Replace {
			if modfile.IsDirectoryPath(replace.New.Path) {
				folders = append(folders, filepath.Join(module, replace.New.Path))
			}
		}
	}
	for _, folder := range folders {
		folder = filepath.ToSlash(filepath.Clean(folder))
		addMatches(files, tr.files, []string{folder + "/**/*"})
	}
	return nil
}

func addMatches(files map[string]bool, all, globs []string) {
	for _, file := range all {
		if mise.MatchSources(globs, file) {
			files[file] = true
		}
	}
}

// resolveFrom returns word as a path: absolute as given, or relative to the task's folder, the root when it has none.
func resolveFrom(root, dir, word string) string {
	if filepath.IsAbs(word) {
		return word
	}
	if dir == "" {
		dir = root
	}
	return filepath.Join(dir, word)
}

// findRelativePath returns path from root, with root's and path's links resolved alike.
func findRelativePath(root, path string) string {
	rel, err := filepath.Rel(mise.ResolvePath(root), mise.ResolvePath(path))
	if err != nil {
		return path
	}
	return rel
}

// checkInputsCovered: every file a check task, or a part of one, reads (listReads) is one its sources match, a part's
// with its task's, so no edit to it lets reuse answer with a pass from before the edit.
func checkInputsCovered(tr tree, reads readsOf) ([]problem, error) {
	var found []problem
	for _, u := range slices.SortedFunc(maps.Keys(reads), compareUnits) {
		globs, err := resolveUnitSources(tr.tasks, tr.root, u)
		if err != nil {
			return nil, err
		}
		var missed []string
		for _, file := range reads[u] {
			if !mise.MatchSources(globs, file) {
				missed = append(missed, file)
			}
		}
		if len(missed) > 0 {
			found = append(found, problem{u.String(), fmt.Sprintf("reads %d files its sources leave out, such as %s",
				len(missed), strings.Join(missed[:min(3, len(missed))], ", "))})
		}
	}
	return found, nil
}

// readRepository reads the repository's tree: its tasks through mise (mise.toml by fixture.FindOutside), and its files
// as git lists them. go test keys no file the listing or go list reads: the gate's uncached run rechecks it, and
// check:test-loaded reruns it, since it loads packages.
func readRepository(t *testing.T) tree {
	t.Helper()
	root := fixture.FindRepositoryRoot(t)
	files, err := git.ListFiles(root)
	if err != nil {
		t.Fatal(err)
	}
	vars, err := mise.ReadVars(t.Context(), root, nil)
	if err != nil {
		t.Fatal(err)
	}
	return tree{root: root, files: files, vars: vars, tasks: loadTasks(t)}
}

// Each check task's sources match every file it reads, so reuse never answers with a pass from before an edit to one.
func TestEveryCheckDeclaresWhatItReads(t *testing.T) {
	tr := readRepository(t)
	reads, err := listReads(tr)
	if err != nil {
		t.Fatal(err)
	}
	found, err := checkInputsCovered(tr, reads)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range found {
		t.Errorf("task %s %s", p.task, p.msg)
	}
}

// The rule bites on every check task and every part of one: for each, leaving out one of its sources leaves out a file
// it reads, so a list missing that input fails. A part's own sources and its task's each bite. A source that matches
// nothing the rule can see is the list's own caution, and may stay.
func TestLeavingAnInputOutFailsEveryCheck(t *testing.T) {
	tr := readRepository(t)
	reads, err := listReads(tr)
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range slices.SortedFunc(maps.Keys(reads), compareUnits) {
		for _, name := range slices.DeleteFunc([]string{u.task, u.part}, func(name string) bool { return name == "" }) {
			task := tr.tasks[name]
			bites := false
			for i, source := range task.Sources {
				if strings.HasPrefix(source, "!") {
					continue
				}
				short := task
				short.Sources = slices.Delete(slices.Clone(task.Sources), i, i+1)
				tr.tasks[name] = short
				found, err := checkInputsCovered(tr, readsOf{u: reads[u]})
				if err != nil {
					t.Fatal(err)
				}
				bites = bites || len(found) > 0
			}
			tr.tasks[name] = task
			if !bites {
				t.Errorf("%s: no source of %s's %q is the only one to match a file it reads; the rule sees none of "+
					"its inputs", u, name, task.Sources)
			}
		}
	}
}

// The rule reports each input a fixture's check task leaves out, and only those: a package its Go program imports, a
// Swift package its package depends on, though not that package's tests, a folder its run line names, the sources of a
// task it runs, a file or folder a Gradle build file or a Swift test names outside its folder, what a program a wrapper
// runs reads (golangci-lint's configuration, behind tools/cmd/work; SwiftLint's folders, behind heavy's -simulator and
// its quoted model), and, for each part of a task, the package of each test target it names, as the XcodeGen spec it
// generates places it, and the specs that spec includes.
func TestTheInputsRuleOnAFixture(t *testing.T) {
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{
		"go.work":                        "go 1.27.0\n\nuse ./tools\n",
		"tools/go.mod":                   "module fixture.test/tools\n\ngo 1.27.0\n",
		"tools/cmd/x/main.go":            "package main\n\nimport _ \"fixture.test/tools/internal/y\"\n\nfunc main() {}\n",
		"tools/internal/y/y.go":          "package y\n",
		"ios/Packages/A/Package.swift":   "let p = Package(dependencies: [.package(path: \"../B\")])\n",
		"ios/Packages/A/Sources/a.swift": "",
		"ios/Packages/B/Package.swift":   "let p = Package()\n",
		"ios/Packages/B/Sources/b.swift": "",
		"android/app/build.gradle.kts":   "",
		"core/api/api.go":                "package api\n",
		"tools/cmd/work/main.go":         "package main\n\nfunc main() {}\n",
		"tools/cmd/heavy/main.go":        "package main\n\nfunc main() {}\n",
		".golangci.yml":                  "version: \"2\"\n",
		"golden/wire.txt":                "",
		"lexicon/verbs.txt":              "",
		"android/lib/build.gradle.kts": "tasks.test { inputs.files(\"../../golden/wire.txt\") }\n" +
			"tasks.processResources { from(rootProject.projectDirectory.dir(\"../lexicon\")) }\n",
		"ios/Packages/C/Package.swift":        "let p = Package()\n",
		"ios/Packages/C/Tests/G.swift":        "let url = URL(filePath: #filePath).appending(path: \"../../../../../golden/\")\n",
		"ios/Packages/D/Package.swift":        "let p = Package(dependencies: [.package(path: \"../C\")])\n",
		"ios/Packages/D/Sources/d.swift":      "",
		"ios/Packages/E/Package.swift":        "let p = Package(dependencies: [.package(path: \"../B\")])\n",
		"ios/Packages/E/Tests/ETests/e.swift": "",
		"ios/Packages/F/Package.swift":        "let p = Package()\n",
		"ios/Packages/F/Tests/FTests/f.swift": "",
		"ios/base.yml":                        "options: {}\n",
		"ios/tests.yml": "include:\n  - base.yml\npackages:\n  E:\n    path: Packages/E\n  F:\n    path: Packages/F\n" +
			"schemes:\n  Tests:\n    test:\n      targets:\n        - package: E/ETests\n        - package: F/FTests\n",
		"mise.toml": `[tasks.check]
depends = ["check:*"]

[tasks."check:go"]
outputs = []
sources = ["tools/cmd/**/*", "tools/go.mod", "tools/go.sum", "go.work", "go.work.sum", "mise.toml"]
run = "go run ./tools/cmd/reuse go run ./tools/cmd/x"

[tasks."check:ios"]
outputs = []
dir = "ios/Packages/A"
sources = ["**/*", "{{config_root}}/mise.toml"]
run = "go run {{config_root}}/tools/cmd/reuse xcodebuild test -scheme A"

[tasks."check:android"]
outputs = []
sources = ["mise.toml"]
run = "go run ./tools/cmd/reuse sh -c 'mise run bind && gradle -p android lint'"

[tasks."check:gradle"]
outputs = []
sources = ["android/**/*", "mise.toml"]
run = "go run ./tools/cmd/reuse gradle -p android lint"

[tasks."check:swift"]
outputs = []
dir = "ios/Packages/C"
sources = ["**/*", "{{config_root}}/mise.toml"]
run = "go run {{config_root}}/tools/cmd/reuse xcodebuild test -scheme C"

# D's build compiles C but not C's tests, so what they name is no input of it.
[tasks."check:dependency"]
outputs = []
dir = "ios/Packages/D"
sources = ["**/*", "{{config_root}}/ios/Packages/C/**/*", "{{config_root}}/mise.toml"]
run = "go run {{config_root}}/tools/cmd/reuse xcodebuild test -scheme D"

[tasks."check:lint"]
outputs = []
sources = ["tools/**/*", "go.work", "go.work.sum", "mise.toml"]
run = "go run ./tools/cmd/reuse go run ./tools/cmd/work -configurations golangci-lint run {patterns}"

[tasks."check:simulator"]
outputs = []
sources = ["tools/cmd/**/*", "tools/go.mod", "tools/go.sum", "go.work", "go.work.sum", "mise.toml"]
run = "go run ./tools/cmd/reuse go run ./tools/cmd/heavy -simulator 'iPhone 17' swiftlint lint"

# Each part reads its package and what that depends on; both read the spec and what it includes.
[tasks."check:parts"]
outputs = []
sources = ["ios/tests.yml", "tools/cmd/**/*", "tools/go.mod", "tools/go.sum", "go.work", "go.work.sum", "mise.toml"]
run = 'go run ./tools/cmd/reuse -part parts:e=-only-testing:ETests -part parts:f=-only-testing:FTests sh -c "xcodegen generate --spec ios/tests.yml --project ios && go run ./tools/cmd/heavy xcodebuild test -project ios/Tests.xcodeproj -scheme Tests \"\$@\"" sh'

[tasks."parts:e"]
sources = ["ios/Packages/E/**/*"]

[tasks."parts:f"]
sources = ["ios/Packages/F/**/*"]

[tasks.bind]
sources = ["core/**/*"]
run = "true"
`})
	fixture.CreateRepo(t, dir)
	files, err := git.ListFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	tasks, err := mise.ListTasks(t.Context(), dir, mise.MakeIsolated(dir))
	if err != nil {
		t.Fatal(err)
	}
	tr := tree{root: dir, files: files, vars: map[string]string{}, tasks: tasks}
	reads, err := listReads(tr)
	if err != nil {
		t.Fatal(err)
	}
	found, err := checkInputsCovered(tr, reads)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, p := range found {
		got[p.task] = p.msg
	}
	for name, want := range map[string]string{
		"check:go":                   "tools/internal/y/y.go",
		"check:ios":                  "ios/Packages/B/Package.swift",
		"check:android":              "android/app/build.gradle.kts, android/lib/build.gradle.kts, core/api/api.go",
		"check:gradle":               "golden/wire.txt, lexicon/verbs.txt",
		"check:swift":                "golden/wire.txt",
		"check:lint":                 ".golangci.yml",
		"check:simulator":            "ios/Packages/A/Sources/a.swift",
		"check:parts's part parts:e": "ios/Packages/B/Package.swift",
		"check:parts's part parts:f": "reads 1 files its sources leave out, such as ios/base.yml",
	} {
		if !strings.Contains(got[name], want) {
			t.Errorf("task %s: %q; want a problem naming %s", name, got[name], want)
		}
	}
	if got["check:dependency"] != "" {
		t.Errorf("task check:dependency: %q; want none: a package's build reads no test of a package it depends on",
			got["check:dependency"])
	}
	if len(got) != 9 {
		t.Errorf("problems %q; want one for each of the seven tasks, and for both parts of check:parts", got)
	}
}
