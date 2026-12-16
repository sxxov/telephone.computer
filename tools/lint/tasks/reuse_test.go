package tasks_test

import (
	"context"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

// reusePattern is the start of a check task's one run line: tools/cmd/reuse, from the root or the task's folder.
var reusePattern = regexp.MustCompile(`^go run (\./|\{\{config_root\}\}/)tools/cmd/reuse `)

// checkChecksReuse: every check task runs its command through tools/cmd/reuse, in one run line, so a pass of the same
// inputs answers it; declares the sources reuse keys that pass by; and has no outputs, since mise skips a task with
// sources and no outputs itself, by modification times in one checkout. It depends on no task but another check task:
// mise runs a dependency before reuse can answer, so a dependency such as a bind runs inside the reused command.
func checkChecksReuse(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		if !strings.HasPrefix(name, "check:") {
			continue
		}
		if scripts := listScripts(task); len(scripts) != 1 || len(task.Run) != 1 || !reusePattern.MatchString(scripts[0]) {
			found = append(found, problem{name, "runs outside tools/cmd/reuse: write one run line, go run " +
				"./tools/cmd/reuse <command>"})
		}
		if len(task.Sources) == 0 {
			found = append(found, problem{name, "declares no sources, which tools/cmd/reuse keys its pass by"})
		}
		if task.Outputs.Auto || len(task.Outputs.Globs) > 0 {
			found = append(found, problem{name, "lets mise skip it by modification times: write outputs = [] " +
				"(extends = \"check\")"})
		}
		for _, dep := range task.Depends {
			if !strings.HasPrefix(dep, "check:") {
				found = append(found, problem{name, "depends on " + dep + ", which mise runs before tools/cmd/reuse " +
					"can answer: run it inside the reused command"})
			}
		}
	}
	return found
}

// listFedChecks returns the check tasks whose sources, or one of whose parts' with them, match file, slash-separated
// from the root: those a commit of file alone runs again, the rest reused.
func listFedChecks(t *testing.T, root string, tasks map[string]mise.Task, file string) []string {
	t.Helper()
	var fed []string
	for name, task := range tasks {
		if !strings.HasPrefix(name, "check:") {
			continue
		}
		units, err := listUnits(name, task)
		if err != nil {
			t.Fatal(err)
		}
		for _, u := range units {
			globs, err := resolveUnitSources(tasks, root, u)
			if err != nil {
				t.Fatal(err)
			}
			if mise.MatchSources(globs, file) {
				fed = append(fed, name)
				break
			}
		}
	}
	slices.Sort(fed)
	return fed
}

// A plan-only commit, such as a ticket's close, feeds only the static rules that read the whole tree: no go test,
// Simulator or Gradle run starts for it.
func TestAPlanOnlyCommitStartsNoHeavyCheck(t *testing.T) {
	tr := readRepository(t)
	for _, file := range []string{"plan/tickets/ticket.md", "plan/outcomes/engineering.json"} {
		for _, name := range listFedChecks(t, tr.root, tr.tasks, file) {
			if slices.ContainsFunc(listRunWords(tr, tr.tasks[name]), isHeavyWrapper) {
				t.Errorf("a commit of %s alone runs %s again, a heavy job", file, name)
			}
		}
	}
}

// A Go commit outside the bound core (server/, tools/, evals/) feeds none of the app checks: the Simulator packages,
// the Swift client and Gradle are reused. One in core/, shared/ or third_party/ feeds check:android, whose Lint and
// unit tests read the bound core.
func TestAGoCommitOutsideTheCoreStartsNoAppCheck(t *testing.T) {
	tr := readRepository(t)
	root, all := tr.root, tr.tasks
	app := func(name string) bool {
		words := listRunWords(tr, all[name])
		return slices.ContainsFunc(words, func(word string) bool {
			return slices.Contains([]string{"xcodebuild", "swift", "gradle"}, word)
		}) && slices.ContainsFunc(words, isHeavyWrapper)
	}
	outside := []string{"server/store/store.go", "tools/cmd/links/main.go", "tools/lint/lint.go", "evals/dataset.go"}
	for _, file := range outside {
		for _, name := range listFedChecks(t, root, all, file) {
			if app(name) {
				t.Errorf("a commit of %s alone runs %s again", file, name)
			}
		}
	}
	if fed := listFedChecks(t, root, all, "core/store/store.go"); !slices.Contains(fed, "check:android") {
		t.Errorf("a commit of core/store/store.go feeds %q; want check:android among them, which reads the bound core",
			fed)
	}
}

func TestEveryCheckReusesItsInputs(t *testing.T) {
	for _, p := range checkChecksReuse(loadTasks(t)) {
		t.Errorf("task %s %s", p.task, p.msg)
	}
}

// The rules report each check task that would run unreused, be skipped by mise, start a dependency before reuse
// answers, or start a heavy job before the static rules pass, and no task that does none of these.
func TestReuseRulesOnAFixture(t *testing.T) {
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{"mise.toml": `[vars]
heavy = "go run ./tools/cmd/heavy"

[task_templates.check]
outputs = []

[tasks.check]
depends = ["check:*"]

[tasks."check:fmt"]
extends = "check"
sources = ["**/*.go"]
run = "go run ./tools/cmd/reuse gofmt -l ."

[tasks."check:vet"]
extends = "check"
sources = ["**/*.go"]
run = "go run ./tools/cmd/reuse go vet ./..."

[tasks."check:test"]
extends = "check"
sources = ["**/*.go"]
wait_for = ["check:fmt", "check:vet"]
run = "go run ./tools/cmd/reuse go run ./tools/cmd/heavy go test -timeout=1m ./..."

[tasks."check:ios"]
extends = "check"
sources = ["ios/**/*"]
wait_for = ["check:test"]
dir = "ios"
run = "go run {{config_root}}/tools/cmd/reuse {{vars.heavy}} xcodebuild test"

[tasks."check:early"]
extends = "check"
sources = ["**/*.go"]
wait_for = ["check:fmt"]
run = "go run ./tools/cmd/reuse go run ./tools/cmd/heavy gradle -p android lint"

[tasks."check:plain"]
sources = ["**/*.go"]
run = "gofmt -l ."

[tasks."check:two"]
extends = "check"
run = ["go run ./tools/cmd/reuse buf lint", "go run ./tools/cmd/breaking"]

[tasks."check:bound"]
extends = "check"
sources = ["android/**/*"]
depends = ["bind", "check:fmt"]
wait_for = ["check:fmt", "check:vet", "check:plain", "check:two"]
run = "go run ./tools/cmd/reuse go run ./tools/cmd/heavy gradle -p android lint"

[tasks.bind]
run = "go run ./tools/cmd/heavy gomobile bind ./core/api"
`, "ios/.keep": ""})
	env := mise.MakeIsolated(dir)
	tasks, err := mise.ListTasks(t.Context(), dir, env)
	if err != nil {
		t.Fatal(err)
	}
	graph, err := mise.ListGraph(context.Background(), dir, env, "check")
	if err != nil {
		t.Fatal(err)
	}
	vars, err := mise.ReadVars(t.Context(), dir, env)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string][]string{}
	for _, p := range slices.Concat(checkChecksReuse(tasks), checkRulesComeFirst(graph, tree{root: dir, vars: vars, tasks: tasks})) {
		got[p.task] = append(got[p.task], p.msg)
	}
	want := map[string][]string{
		"check:early": {"without waiting for the static rules (extends = \"after-rules\"): check:plain, " +
			"check:two, check:vet"},
		"check:ios":   {"check:plain, check:two"},
		"check:test":  {"check:plain, check:two"},
		"check:plain": {"runs outside tools/cmd/reuse", "lets mise skip it by modification times"},
		"check:two":   {"runs outside tools/cmd/reuse", "declares no sources"},
		"check:bound": {"depends on bind, which mise runs before tools/cmd/reuse can answer"},
		"bind":        {"runs a heavy job without waiting for the static rules"},
	}
	for _, name := range slices.Sorted(maps.Keys(tasks)) {
		for _, fragment := range want[name] {
			if !slices.ContainsFunc(got[name], func(msg string) bool { return strings.Contains(msg, fragment) }) {
				t.Errorf("task %s: no problem saying %q; got %q", name, fragment, got[name])
			}
		}
		if len(got[name]) > len(want[name]) {
			t.Errorf("task %s: problems %q; want only %q", name, got[name], want[name])
		}
	}
	if len(got) != len(want) {
		t.Errorf("problems for %d tasks: %s", len(got), fmt.Sprint(got))
	}
}
