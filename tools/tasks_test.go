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
		"check:android":      "gradle --no-daemon -p android :lint:detekt:detekt :lint:detekt:check :lint:konsist:check :app:lintDebug",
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
var taskRules = []func(map[string]mise.Task) []problem{
	emulatorsSaveNoSnapshot, oneLiners, goTestsStopWhenHung, gradleVerifiesEveryDependency,
}

// gradleVerifiesEveryDependency: no task loosens Gradle's dependency verification, which fails a build on any artifact
// whose sha256 android/gradle/verification-metadata.xml does not hold. The property org.gradle.dependency.verification,
// by -D, --system-prop or GRADLE_OPTS, and the flag --dependency-verification (-F) make it lenient or off; the flag
// --write-verification-metadata (-M) writes whatever the run downloads into the metadata.
func gradleVerifiesEveryDependency(tasks map[string]mise.Task) []problem {
	var found []problem
	loosen := func(name, word string) {
		found = append(found, problem{name, "loosens Gradle's dependency verification: " + word})
	}
	for name, task := range tasks {
		for _, script := range scripts(task) {
			for _, word := range strings.Fields(script) {
				if strings.Contains(word, "org.gradle.dependency.verification") {
					loosen(name, word)
				}
			}
		}
		for _, words := range commands(scripts(task)) {
			at := slices.IndexFunc(words, func(word string) bool {
				return filepath.Base(word) == "gradle" || filepath.Base(word) == "gradlew"
			})
			if at < 0 {
				continue
			}
			for _, word := range words[at+1:] {
				flag, _, _ := strings.Cut(word, "=")
				if flag == "--dependency-verification" || flag == "--write-verification-metadata" ||
					strings.HasPrefix(word, "-F") || strings.HasPrefix(word, "-M") {
					loosen(name, word)
				}
			}
		}
	}
	return found
}

// reviewedVerification is the configuration of android/gradle/verification-metadata.xml as reviewed, a line each:
// Gradle checks every dependency's metadata and artifacts against the sha256 checksums the file lists, and no
// signatures, so it trusts no key. Anything more trusts what no checksum checks: a trusted-artifacts entry matches by
// file name in every configuration, classpaths included.
var reviewedVerification = []string{"<verify-metadata>true</verify-metadata>", "<verify-signatures>false</verify-signatures>"}

var xmlComment = regexp.MustCompile(`(?s)<!--.*?-->`)

// verificationLoosened finds what loosens the Android build's dependency verification in the files under root, a task's
// command line aside: android/gradle.properties setting org.gradle.dependency.verification, and a configuration in the
// metadata other than the reviewed one. Comments, blank lines and indentation change nothing Gradle does.
func verificationLoosened(root string) ([]baselines.Finding, error) {
	const properties, metadata = "android/gradle.properties", "android/gradle/verification-metadata.xml"
	var found []baselines.Finding
	src, err := os.ReadFile(filepath.Join(root, properties))
	if err != nil {
		return nil, err
	}
	for i, line := range strings.Split(string(src), "\n") {
		line = strings.TrimSpace(line)
		if end := strings.IndexAny(line, "=: \t"); end >= 0 {
			line = line[:end]
		}
		if line == "org.gradle.dependency.verification" {
			found = append(found, baselines.Finding{Pos: properties + ":" + strconv.Itoa(i+1), Message: "sets " +
				"org.gradle.dependency.verification, which makes dependency verification lenient or off: leave it strict"})
		}
	}
	if src, err = os.ReadFile(filepath.Join(root, metadata)); err != nil {
		return nil, err
	}
	text := string(src)
	start, end := strings.Index(text, "<configuration>"), strings.Index(text, "</configuration>")
	if strings.Count(text, "<configuration") != 1 || start < 0 || end < start {
		return append(found, baselines.Finding{Pos: metadata + ":1", Message: "has not one <configuration> block"}), nil
	}
	var lines []string
	for _, line := range strings.Split(xmlComment.ReplaceAllString(text[start+len("<configuration>"):end], ""), "\n") {
		if line = strings.TrimSpace(line); line != "" {
			lines = append(lines, line)
		}
	}
	if !slices.Equal(lines, reviewedVerification) {
		found = append(found, baselines.Finding{
			Pos:     metadata + ":" + strconv.Itoa(strings.Count(text[:start], "\n")+1),
			Message: "configures dependency verification other than as reviewed: " + strings.Join(reviewedVerification, ""),
		})
	}
	return found, nil
}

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

// Dependency verification stays strict, as reviewed: strict mode fails a build on an artifact that changed, and this
// stops a change that loosens the check itself. No task does (gradleVerifiesEveryDependency), nor android/'s files.
func TestDependencyVerificationStaysStrict(t *testing.T) {
	found, err := verificationLoosened("..")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range found {
		t.Errorf("%s: %s", f.Pos, f.Message)
	}
}

// The rules report each bad task in testdata/tasks, as mise reads it, at its header's # want mark, and each loosening
// in its android/ at its line's, and nothing else.
func TestTaskRulesOnTheFixture(t *testing.T) {
	lint := func(dir string) ([]baselines.Finding, error) {
		all, err := mise.Tasks(t.Context(), dir, mise.Isolated(dir))
		if err != nil {
			return nil, err
		}
		lines := headers(t, filepath.Join(dir, "mise.toml"))
		found, err := verificationLoosened(dir)
		if err != nil {
			return nil, err
		}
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
