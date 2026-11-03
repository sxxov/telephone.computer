package tools_test

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

var separator = regexp.MustCompile(`&&|\|\||;|\|`)

// tasks reads the repository's tasks through mise.
func tasks(t *testing.T) map[string]mise.Task {
	t.Helper()
	all, err := mise.Tasks(t.Context(), "..", nil)
	if err != nil {
		t.Fatal(err)
	}
	return all
}

// Every tool that guards a merge is switched on: mise run check runs every check:* task, each task below runs its
// tool, and the gate, the nightly and the audit are tasks.
func TestEveryCheckIsSwitchedOn(t *testing.T) {
	all := tasks(t)
	if got := all["check"].Depends; !slices.Equal(got, []string{"check:*"}) {
		t.Errorf("check depends on %q; want every check:* task", got)
	}
	for name, run := range map[string]string{
		"check:fmt":          "go run ./tools/cmd/work golangci-lint fmt --diff {modules}",
		"check:lint":         "go run ./tools/cmd/work golangci-lint run {patterns}",
		"check:vet":          "go vet work",
		"check:test":         "go test -timeout=2m work",
		"test:race":          "go test -race -count=1 -timeout=10m work",
		"check:analyzers":    "go run ./tools/cmd/analyze",
		"check:analyzers-v1": "go run ./tools/cmd/analyze -v1",
		"check:audit":        "go run ./tools/cmd/audit",
		"check:links":        "go run ./tools/links",
		"check:suppressions": "go run ./tools/suppressions",
		"check:tidy":         "go run ./tools/tidy -check",
		"check:swiftlint":    "swiftlint lint --strict --quiet --config ios/.swiftlint.yml",
		"check:swift-format": "swift format lint --strict --recursive --parallel ios",
		"check:ktlint":       "ktlint --relative 'android/**/*.kt*' '!**/build/**' '!**/gen/**' '!**/fixtures/**'",
		"check:android":      "gradle --no-daemon -p android :lint:detekt:detekt :lint:detekt:check :lint:konsist:check :lint:marks:check",
		"tidy":               "go run ./tools/tidy",
		"audit":              "go run ./tools/cmd/audit",
		"gate":               "go run ./tools/gate",
		"nightly":            "go run ./tools/nightly",
	} {
		if got := scripts(all[name]); !slices.Equal(got, []string{run}) {
			t.Errorf("task %s runs %q; want %q", name, got, run)
		}
	}
}

// No task repeats go.work's module list: the Go checks read go.work (tools/workspace). A task about one module, such
// as the server's licences, may name it.
func TestNoTaskListsTheModules(t *testing.T) {
	module := regexp.MustCompile(`^(\./)?(core|server|shared|tools)(/\.\.\.)?$`)
	for name, task := range tasks(t) {
		named := map[string]bool{}
		for _, words := range commands(scripts(task)) {
			for _, word := range words {
				if m := module.FindStringSubmatch(word); m != nil {
					named[m[2]] = true
				}
			}
		}
		if len(named) > 1 {
			t.Errorf("task %s lists the modules itself: %q", name, scripts(task))
		}
	}
}

// scripts are the shell scripts a task runs, leaving out the other tasks it runs.
func scripts(task mise.Task) []string {
	var all []string
	for _, command := range task.Run {
		if command.Script != "" {
			all = append(all, command.Script)
		}
	}
	return all
}

// commands splits shell scripts into their commands' words.
func commands(scripts []string) [][]string {
	var all [][]string
	for _, script := range scripts {
		for _, command := range separator.Split(script, -1) {
			words := strings.Fields(command)
			for len(words) > 0 && strings.Contains(words[0], "=") { // VAR=value before the program
				words = words[1:]
			}
			if len(words) > 0 {
				all = append(all, words)
			}
		}
	}
	return all
}

// problem is what a task rule finds in a task.
type problem struct {
	task string
	msg  string
}

// taskRules hold every task; each runs on the repository's tasks and on testdata/tasks's.
var taskRules = []func(map[string]mise.Task) []problem{emulatorsSaveNoSnapshot, oneLiners, goTestsStopWhenHung}

// goTestsStopWhenHung: every go test a task runs passes -timeout, a stop for hung tests. Without one, a test that waits
// on what never comes holds the run for go test's default 10 minutes. It is no budget: RFC 9.1's budgets are measured.
// The gate and the nightly run go test only through tasks.
func goTestsStopWhenHung(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, words := range commands(scripts(task)) {
			if filepath.Base(words[0]) != "go" || len(words) < 2 || words[1] != "test" {
				continue
			}
			if !slices.ContainsFunc(words[2:], func(word string) bool {
				flag, _, _ := strings.Cut(strings.TrimLeft(word, "-"), "=")
				return strings.HasPrefix(word, "-") && flag == "timeout"
			}) {
				found = append(found, problem{name, "runs go test without -timeout, a stop for hung tests: " +
					strings.Join(words, " ")})
			}
		}
	}
	return found
}

// emulatorsSaveNoSnapshot: every task that starts an emulator passes -no-snapshot. An AVD with
// fastboot.forceFastBoot=yes (telephone-capture-36) otherwise saves a new 3.8 GB snapshot each time it exits.
func emulatorsSaveNoSnapshot(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, words := range commands(scripts(task)) {
			if filepath.Base(words[0]) == "emulator" && !slices.Contains(words[1:], "-no-snapshot") {
				found = append(found, problem{name,
					fmt.Sprintf("starts an emulator without -no-snapshot: %s", strings.Join(words, " "))})
			}
		}
	}
	return found
}

// oneLiners: tasks are one-liners. Any logic is a tested Go program in tools/, never a file, whether mise.toml names
// it or it sits in a task folder, nor a script of several lines.
func oneLiners(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		if task.File != "" {
			found = append(found, problem{name, "runs a file, " + task.File + ": write the logic as a tested Go " +
				"program in tools/"})
		}
		for _, script := range scripts(task) {
			if strings.Contains(strings.TrimSpace(script), "\n") {
				found = append(found, problem{name, "runs a multi-line script: write the logic as a tested Go " +
					"program in tools/"})
			}
		}
	}
	return found
}

func TestTasksKeepTheRules(t *testing.T) {
	all := tasks(t)
	for _, rule := range taskRules {
		for _, p := range rule(all) {
			t.Errorf("task %s %s", p.task, p.msg)
		}
	}
}

// The rules report each bad task in testdata/tasks, as mise reads it, at its header's # want mark, and nothing else.
func TestTaskRulesOnTheFixture(t *testing.T) {
	lint := func(dir string) ([]baselines.Finding, error) {
		all, err := mise.Tasks(t.Context(), dir, mise.Isolated(dir))
		if err != nil {
			return nil, err
		}
		lines := headers(t, filepath.Join(dir, "mise.toml"))
		var found []baselines.Finding
		for _, rule := range taskRules {
			for _, p := range rule(all) {
				found = append(found, baselines.Finding{Pos: "mise.toml:" + strconv.Itoa(lines[p.task]), Message: p.msg})
			}
		}
		return found, nil
	}
	fixture.Lint(t, filepath.Join("testdata", "tasks"), driver.HashWant, nil, lint)
}

// headers are the line of each task's [tasks.<name>] header in a mise.toml, where its marks sit: mise reads the
// tasks, and says nothing of lines.
func headers(t *testing.T, path string) map[string]int {
	t.Helper()
	src, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines := map[string]int{}
	for i, line := range strings.Split(string(src), "\n") {
		if name, ok := strings.CutPrefix(line, "[tasks."); ok {
			name, _, _ = strings.Cut(name, "]")
			lines[strings.Trim(name, `"`)] = i + 1
		}
	}
	return lines
}

func TestCommands(t *testing.T) {
	got := commands([]string{"A=1 emulator -avd x -no-snapshot && adb wait", "emulator -avd y"})
	want := [][]string{{"emulator", "-avd", "x", "-no-snapshot"}, {"adb", "wait"}, {"emulator", "-avd", "y"}}
	if !slices.EqualFunc(got, want, slices.Equal) {
		t.Fatalf("commands = %q; want %q", got, want)
	}
}
