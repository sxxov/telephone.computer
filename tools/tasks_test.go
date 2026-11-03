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
	"telephone.computer/tools/internal/mise"
)

var (
	quoted    = regexp.MustCompile(`"((?:[^"\\]|\\.)*)"|'([^']*)'`)
	separator = regexp.MustCompile(`&&|\|\||;|\|`)
	want      = regexp.MustCompile(`# want "([^"]*)"`)
)

// read parses the mise.toml-shaped file at path.
func read(t *testing.T, path string) mise.File {
	t.Helper()
	src, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return mise.Parse(src)
}

// tasks reads the repository's tasks as name -> field -> raw value, enough to see what each task runs.
func tasks(t *testing.T) map[string]map[string]string {
	t.Helper()
	file := read(t, "../mise.toml")
	all := map[string]map[string]string{}
	for name, task := range file.Tasks {
		all[name] = task.Fields
	}
	return all
}

// Every tool that guards a merge is switched on: mise run check runs every check:* task, each task below runs its
// tool, and the gate, the nightly and the audit are tasks.
func TestEveryCheckIsSwitchedOn(t *testing.T) {
	all := tasks(t)
	if got := all["check"]["depends"]; got != `["check:*"]` {
		t.Errorf("check depends on %s; want every check:* task", got)
	}
	for name, run := range map[string]string{
		"check:fmt":          `"go run ./tools/cmd/work golangci-lint fmt --diff {modules}"`,
		"check:lint":         `"go run ./tools/cmd/work golangci-lint run {patterns}"`,
		"check:vet":          `"go vet work"`,
		"check:test":         `"go test work"`,
		"check:analyzers":    `"go run ./tools/cmd/analyze"`,
		"check:analyzers-v1": `"go run ./tools/cmd/analyze -v1"`,
		"check:audit":        `"go run ./tools/cmd/audit"`,
		"check:links":        `"go run ./tools/links"`,
		"check:tidy":         `"go run ./tools/tidy -check"`,
		"tidy":               `"go run ./tools/tidy"`,
		"audit":              `"go run ./tools/cmd/audit"`,
		"gate":               `"go run ./tools/gate"`,
		"nightly":            `"go run ./tools/nightly"`,
	} {
		if got := all[name]["run"]; got != run {
			t.Errorf("task %s runs %s; want %s", name, got, run)
		}
	}
}

// No task repeats go.work's module list: the Go checks read go.work (tools/workspace). A task about one module, such
// as the server's licences, may name it.
func TestNoTaskListsTheModules(t *testing.T) {
	module := regexp.MustCompile(`^(\./)?(core|server|shared|tools)(/\.\.\.)?$`)
	for name, fields := range tasks(t) {
		named := map[string]bool{}
		for _, words := range commands(fields["run"]) {
			for _, word := range words {
				if m := module.FindStringSubmatch(word); m != nil {
					named[m[2]] = true
				}
			}
		}
		if len(named) > 1 {
			t.Errorf("task %s lists the modules itself: %s", name, fields["run"])
		}
	}
}

// commands splits a task's raw run value, a string or an array of strings, into its shell commands' words.
func commands(run string) [][]string {
	var all [][]string
	for _, m := range quoted.FindAllStringSubmatch(run, -1) {
		script := strings.ReplaceAll(m[1]+m[2], `\"`, `"`)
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

// problem is what a task rule finds, at the line of its task's header or of a [tasks] table.
type problem struct {
	line int
	msg  string
}

// taskRules hold every task; each runs on the repository's mise.toml and on testdata/tasks.toml.
var taskRules = []func(mise.File) []problem{emulatorsSaveNoSnapshot, oneLiners}

// emulatorsSaveNoSnapshot: every task that starts an emulator passes -no-snapshot. An AVD with
// fastboot.forceFastBoot=yes (telephone-capture-36) otherwise saves a new 3.8 GB snapshot each time it exits.
func emulatorsSaveNoSnapshot(file mise.File) []problem {
	var found []problem
	for name, task := range file.Tasks {
		for _, words := range commands(task.Fields["run"]) {
			if filepath.Base(words[0]) == "emulator" && !slices.Contains(words[1:], "-no-snapshot") {
				found = append(found, problem{task.Line,
					fmt.Sprintf("task %s starts an emulator without -no-snapshot: %s", name, strings.Join(words, " "))})
			}
		}
	}
	return found
}

// oneLiners: tasks are one-liners, each in its own [tasks.<name>] table where these rules see it. Any logic is a
// tested Go program in tools/, never a script file or a multi-line shell string.
func oneLiners(file mise.File) []problem {
	var found []problem
	for name, task := range file.Tasks {
		run := task.Fields["run"]
		var msg string
		switch {
		case task.Fields["file"] != "":
			msg = "runs a file, " + task.Fields["file"] + ": write the logic as a tested Go program in tools/"
		case strings.HasPrefix(run, `"""`) || strings.HasPrefix(run, `'''`):
			msg = "runs a multi-line script: write the logic as a tested Go program in tools/"
		case strings.HasPrefix(run, "[") && !strings.HasSuffix(run, "]"):
			msg = "spreads its run array over lines: keep it on one"
		case run != "" && !strings.HasPrefix(run, `"`) && !strings.HasPrefix(run, `'`) && !strings.HasPrefix(run, "["):
			msg = "has a run these rules cannot read: " + run
		default:
			continue
		}
		found = append(found, problem{task.Line, "task " + name + " " + msg})
	}
	for _, line := range file.TasksTables {
		found = append(found, problem{line, "a [tasks] table: give each task its own [tasks.<name>] table"})
	}
	return found
}

func TestTasksKeepTheRules(t *testing.T) {
	file := read(t, "../mise.toml")
	for _, rule := range taskRules {
		for _, p := range rule(file) {
			t.Errorf("mise.toml:%d: %s", p.line, p.msg)
		}
	}
	for _, dir := range []string{"../mise-tasks", "../.mise/tasks", "../.config/mise/tasks", "../mise/tasks"} {
		if _, err := os.Stat(dir); err == nil {
			t.Errorf("%s holds file tasks: every task is a one-liner in mise.toml", dir)
		}
	}
}

// The rules report each bad task in testdata/tasks.toml at the line its # want mark is on, and nothing else.
func TestTaskRulesOnTheFixture(t *testing.T) {
	marks, err := driver.ReadMarks("testdata", ".toml", want)
	if err != nil {
		t.Fatal(err)
	}
	if len(marks) == 0 {
		t.Fatal("testdata/tasks.toml marks no problem")
	}
	file := read(t, "testdata/tasks.toml")
	var found []baselines.Finding
	for _, rule := range taskRules {
		for _, p := range rule(file) {
			found = append(found, baselines.Finding{Pos: "tasks.toml:" + strconv.Itoa(p.line), Message: p.msg})
		}
	}
	for _, problem := range marks.Compare(found) {
		t.Error(problem)
	}
}

func TestCommands(t *testing.T) {
	got := commands(`["A=1 emulator -avd x -no-snapshot && adb wait", 'emulator -avd y']`)
	want := [][]string{{"emulator", "-avd", "x", "-no-snapshot"}, {"adb", "wait"}, {"emulator", "-avd", "y"}}
	if !slices.EqualFunc(got, want, slices.Equal) {
		t.Fatalf("commands = %q; want %q", got, want)
	}
}
