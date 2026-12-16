package tasks_test

import (
	"cmp"
	"fmt"
	"maps"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/mise"
	"telephone.computer/tools/internal/passes"
)

// onlyTestingFlag is how a part names the test targets its run adds, as xcodebuild takes them.
const onlyTestingFlag = "-only-testing:"

// testTargetPattern finds a test target a Package.swift declares: .testTarget(name: "MediaTests", ...).
var testTargetPattern = regexp.MustCompile(`\.testTarget\(\s*name:\s*"([^"]+)"`)

// unit is what tools/cmd/reuse keys a pass by: a check task, or one part of one.
type unit struct{ task, part string }

// compareUnits orders units by task, then by part.
func compareUnits(a, b unit) int {
	return cmp.Or(strings.Compare(a.task, b.task), strings.Compare(a.part, b.part))
}

func (u unit) String() string {
	if u.part == "" {
		return u.task
	}
	return u.task + "'s part " + u.part
}

// listParts returns the parts a task's run line names to tools/cmd/reuse, among reuse's own flags, as reuse reads
// them (passes.ParsePartFlag).
func listParts(task mise.Task) ([]passes.PartFlag, error) {
	var parts []passes.PartFlag
	for _, words := range splitCommands(listScripts(task)) {
		at := slices.IndexFunc(words, func(word string) bool { return strings.HasSuffix(word, reuseProgram[1:]) })
		for at++; at > 0 && at < len(words) && strings.HasPrefix(words[at], "-"); at++ {
			if !slices.Contains(wrapperValueFlags, words[at]) || at+1 == len(words) {
				continue
			}
			if words[at] == "-part" || words[at] == "--part" {
				part, err := passes.ParsePartFlag(strings.Trim(words[at+1], `'"`))
				if err != nil {
					return nil, fmt.Errorf("task %s: %w", task.Name, err)
				}
				parts = append(parts, part)
			}
			at++
		}
	}
	return parts, nil
}

// listUnits returns what reuse keys a check task by: each of its parts, or the task itself when it has none.
func listUnits(name string, task mise.Task) ([]unit, error) {
	parts, err := listParts(task)
	if err != nil || len(parts) == 0 {
		return []unit{{task: name}}, err
	}
	units := make([]unit, len(parts))
	for i, part := range parts {
		units[i] = unit{task: name, part: part.Name}
	}
	return units, nil
}

// resolveUnitSources returns the globs that key u, from the root: its task's sources, with its part's after them.
func resolveUnitSources(tasks map[string]mise.Task, root string, u unit) ([]string, error) {
	globs, err := mise.ResolveSources(tasks[u.task], root)
	if err != nil || u.part == "" {
		return globs, err
	}
	part, ok := tasks[u.part]
	if !ok {
		return nil, fmt.Errorf("task %s names part %s, which no task defines", u.task, u.part)
	}
	own, err := mise.ResolveSources(part, root)
	return slices.Concat(globs, own), err
}

// xcodegenSpec is what the inputs rule reads of an XcodeGen spec: the specs it includes, its local packages and its
// schemes' test targets.
type xcodegenSpec struct {
	Include  []any `yaml:"include"`
	Packages map[string]struct {
		Path string `yaml:"path"`
	} `yaml:"packages"`
	Schemes map[string]struct {
		Test struct {
			Targets []any `yaml:"targets"`
		} `yaml:"test"`
	} `yaml:"schemes"`
}

// specTests is a spec's schemes' test targets: each package test target's package folder, from the root, by the
// target's name; and a scheme's other test targets by name, with no folder.
type specTests map[string]string

// readSpec reads the XcodeGen spec at file, from the root: the files it includes, and its schemes' test targets.
func readSpec(tr tree, file string) (includes []string, tests specTests, err error) {
	data, err := os.ReadFile(filepath.Join(tr.root, filepath.FromSlash(file)))
	if err != nil {
		return nil, nil, err
	}
	var spec xcodegenSpec
	if err := yaml.Unmarshal(data, &spec); err != nil {
		return nil, nil, fmt.Errorf("%s: %w", file, err)
	}
	dir := path.Dir(file)
	for _, entry := range spec.Include {
		switch entry := entry.(type) {
		case string:
			includes = append(includes, path.Join(dir, entry))
		case map[string]any:
			if at, ok := entry["path"].(string); ok {
				includes = append(includes, path.Join(dir, at))
			}
		}
	}
	tests = specTests{}
	for _, scheme := range spec.Schemes {
		for _, entry := range scheme.Test.Targets {
			name := ""
			switch entry := entry.(type) {
			case string:
				name = entry
			case map[string]any:
				if pkg, ok := entry["package"].(string); ok {
					owner, target, _ := strings.Cut(pkg, "/")
					local, ok := spec.Packages[owner]
					if !ok || local.Path == "" {
						return nil, nil, fmt.Errorf("%s: test target %s is in %s, which is no local package", file,
							target, owner)
					}
					tests[target] = path.Join(dir, local.Path)
					continue
				}
				name, _ = entry["name"].(string)
			}
			tests[name] = ""
		}
	}
	return includes, tests, nil
}

// listSpecs returns the XcodeGen specs a task's run line generates a project from (xcodegen generate --spec).
func listSpecs(tr tree, task mise.Task) []string {
	var specs []string
	for _, words := range listWords(tr, task) {
		for i, word := range words[:max(0, len(words)-1)] {
			if word == "--spec" && slices.Contains(words[:i], "xcodegen") {
				specs = append(specs, filepath.ToSlash(findRelativePath(tr.root, resolveFrom(tr.root, task.Dir,
					words[i+1]))))
			}
		}
	}
	return specs
}

// addPartReads adds what part's arguments make its run read: for each test target it names, the package that holds
// it, as addSwiftPackage adds a tested package. An argument the rule cannot follow is an error, so a part's reads are
// never quietly short.
func addPartReads(files map[string]bool, tr tree, tests specTests, part passes.PartFlag) error {
	for _, arg := range part.Args {
		target, ok := strings.CutPrefix(arg, onlyTestingFlag)
		if !ok {
			return fmt.Errorf("part %s adds %s, whose reads the inputs rule cannot see: name test targets with %s",
				part.Name, arg, onlyTestingFlag)
		}
		if strings.Contains(target, "/") {
			return fmt.Errorf("part %s tests %s, a share of a test target: name test targets whole", part.Name,
				target)
		}
		folder, ok := tests[target]
		if !ok || folder == "" {
			return fmt.Errorf("part %s tests %s, which no package of a spec its task generates holds", part.Name,
				target)
		}
		if err := addSwiftPackage(files, tr, folder); err != nil {
			return err
		}
	}
	return nil
}

// checkPartsTestEverything: a check task's parts test what its run tests with reuse off, as the gate runs it, and no
// more. Each test target of its specs' schemes is in exactly one part, named whole, not by a suite or a test; each part
// names only those; and each package a scheme tests has every test target its Package.swift declares in the scheme.
// Else a target the gate tests would never run in a check, or a new test target would run in neither.
func checkPartsTestEverything(tr tree) ([]problem, error) {
	var found []problem
	for _, name := range slices.Sorted(maps.Keys(tr.tasks)) {
		task := tr.tasks[name]
		parts, err := listParts(task)
		if err != nil {
			return nil, err
		}
		if !strings.HasPrefix(name, "check:") || len(parts) == 0 {
			continue
		}
		tests := specTests{}
		for _, spec := range listSpecs(tr, task) {
			_, more, err := readSpec(tr, spec)
			if err != nil {
				return nil, err
			}
			maps.Copy(tests, more)
		}
		in := map[string][]string{}
		for _, part := range parts {
			for _, arg := range part.Args {
				target := strings.TrimPrefix(arg, onlyTestingFlag)
				if strings.Contains(target, "/") {
					found = append(found, problem{name, fmt.Sprintf("part %s tests %s, a share of a test target: a "+
						"check would run it alone where the gate runs the whole target, so name test targets whole",
						part.Name, target)})
					continue
				}
				in[target] = append(in[target], part.Name)
				if _, ok := tests[target]; !ok {
					found = append(found, problem{name, fmt.Sprintf("part %s tests %s, which its scheme does not",
						part.Name, target)})
				}
			}
		}
		for _, target := range slices.Sorted(maps.Keys(tests)) {
			if len(in[target]) != 1 {
				found = append(found, problem{name, fmt.Sprintf("tests %s in %d parts %q; want one", target,
					len(in[target]), in[target])})
			}
		}
		folders := slices.Compact(slices.Sorted(maps.Values(tests)))
		for _, folder := range slices.DeleteFunc(folders, func(folder string) bool { return folder == "" }) {
			manifest, err := os.ReadFile(filepath.Join(tr.root, folder, "Package.swift"))
			if err != nil {
				return nil, err
			}
			for _, m := range testTargetPattern.FindAllStringSubmatch(string(manifest), -1) {
				if tests[m[1]] != folder {
					found = append(found, problem{name, fmt.Sprintf("leaves out %s, a test target of %s, which "+
						"its scheme tests", m[1], folder)})
				}
			}
		}
	}
	return found, nil
}

// Each check task with parts tests in them every test target its scheme does, once, and every one its packages
// declare.
func TestEveryPartTestsItsPackageWhole(t *testing.T) {
	found, err := checkPartsTestEverything(readRepository(t))
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range found {
		t.Errorf("task %s %s", p.task, p.msg)
	}
}

// The parts rule reports a test target of a package its scheme leaves out, one its scheme tests that no part does, one
// two parts test, one a part tests that its scheme does not, and a part that names a suite of a target, not the
// target; and nothing for a task whose parts test its scheme whole.
func TestThePartsRuleOnAFixture(t *testing.T) {
	dir := t.TempDir()
	run := func(parts string) string {
		return `run = 'go run ./tools/cmd/reuse ` + parts + ` sh -c "xcodegen generate --spec ios/tests.yml ` +
			`--project ios && xcodebuild test -project ios/Tests.xcodeproj -scheme Tests \"\$@\"" sh'`
	}
	fixture.Write(t, dir, map[string]string{
		"ios/Packages/E/Package.swift": `let p = Package(targets: [.testTarget(name: "ETests"), ` +
			`.testTarget(name: "EMoreTests")])` + "\n",
		"ios/Packages/F/Package.swift": `let p = Package(targets: [.testTarget(name: "FTests")])` + "\n",
		"ios/tests.yml": "packages:\n  E:\n    path: Packages/E\n  F:\n    path: Packages/F\nschemes:\n  Tests:\n" +
			"    test:\n      targets:\n        - package: E/ETests\n        - package: F/FTests\n",
		"mise.toml": `[tasks."check:whole"]
outputs = []
sources = ["ios/**/*"]
` + run(`-part p:e=-only-testing:ETests -part p:f=-only-testing:FTests`) + `

[tasks."check:short"]
outputs = []
sources = ["ios/**/*"]
` + run(`-part p:e=-only-testing:ETests`) + `

[tasks."check:twice"]
outputs = []
sources = ["ios/**/*"]
` + run(`-part p:e=-only-testing:ETests,-only-testing:FTests -part p:f=-only-testing:FTests`) + `

[tasks."check:unknown"]
outputs = []
sources = ["ios/**/*"]
` + run(`-part p:e=-only-testing:ETests,-only-testing:GTests -part p:f=-only-testing:FTests`) + `

[tasks."check:suite"]
outputs = []
sources = ["ios/**/*"]
` + run(`-part p:e=-only-testing:ETests/OneSuite -part p:f=-only-testing:FTests`) + `

[tasks."p:e"]
sources = ["ios/Packages/E/**/*"]

[tasks."p:f"]
sources = ["ios/Packages/F/**/*"]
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
	found, err := checkPartsTestEverything(tree{root: dir, files: files, vars: map[string]string{}, tasks: tasks})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string][]string{}
	for _, p := range found {
		got[p.task] = append(got[p.task], p.msg)
	}
	want := map[string][]string{
		"check:short":   {"tests FTests in 0 parts []; want one"},
		"check:twice":   {`tests FTests in 2 parts ["p:e" "p:f"]; want one`},
		"check:unknown": {"part p:e tests GTests, which its scheme does not"},
		"check:suite": {"part p:e tests ETests/OneSuite, a share of a test target: a check would run it alone " +
			"where the gate runs the whole target, so name test targets whole"},
	}
	for name, msgs := range want {
		for _, msg := range msgs {
			if !slices.Contains(got[name], msg) {
				t.Errorf("task %s: %q; want %q among them", name, got[name], msg)
			}
		}
	}
	for name := range got {
		if !strings.Contains(strings.Join(got[name], "\n"), "EMoreTests, a test target of ios/Packages/E") {
			t.Errorf("task %s: %q; want EMoreTests, which E declares and the scheme leaves out", name, got[name])
		}
	}
	if len(got) != 5 {
		t.Errorf("problems %q; want for all five tasks, check:whole only for the scheme's missing target", got)
	}
}
