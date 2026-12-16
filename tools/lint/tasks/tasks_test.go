package tasks_test

import (
	"context"
	"fmt"
	"io/fs"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

var separatorPattern = regexp.MustCompile(`&&|\|\||;|\|`)

// loadTasks reads the repository's tasks through mise, which reads mise.toml (fixture.FindOutside).
func loadTasks(t *testing.T) map[string]mise.Task {
	t.Helper()
	fixture.FindOutside(t, "mise.toml")
	all, err := mise.ListTasks(t.Context(), fixture.FindRepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	return all
}

// Every tool that guards a merge is switched on: mise run check runs every check: task (checkRunsEveryCheckTask), each
// task below runs its tool or its tests, a heavy one in a slot (tools/cmd/heavy), and the gate, the nightly, the audit
// and heavy itself are tasks. deploy:staging runs tools/cmd/deploy, which ships main's commit alone, never a bare fly
// deploy of the folder it runs in.
func TestEveryCheckIsSwitchedOn(t *testing.T) {
	all := loadTasks(t)
	missed, err := checkRunsEveryCheckTask(t.Context(), fixture.FindRepositoryRoot(t), nil, all)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range missed {
		t.Errorf("task %s %s", p.task, p.msg)
	}
	for name, run := range map[string]string{
		"check:fmt":             "go run ./tools/cmd/reuse go run ./tools/cmd/work golangci-lint fmt --diff {modules}",
		"check:lint":            "go run ./tools/cmd/reuse go run ./tools/cmd/work -configurations golangci-lint run --allow-serial-runners {patterns}",
		"check:vet":             "go run ./tools/cmd/reuse go vet work",
		"check:test":            "go run ./tools/cmd/reuse go run ./tools/cmd/heavy go run ./tools/cmd/work -tested go test -timeout=10m {patterns}",
		"check:test-loaded":     "go run ./tools/cmd/reuse go run ./tools/cmd/heavy go run ./tools/cmd/uncached -timeout=10m",
		"test:race":             "go run ./tools/cmd/heavy go run ./tools/cmd/work -tested go test -race -count=1 -timeout=10m {patterns}",
		"check:analyzers":       "go run ./tools/cmd/reuse go run ./tools/cmd/analyze",
		"check:analyzers-v1":    "go run ./tools/cmd/reuse go run ./tools/cmd/analyze -v1",
		"check:audit":           "go run ./tools/cmd/reuse go run ./tools/cmd/audit",
		"check:links":           "go run ./tools/cmd/reuse go run ./tools/cmd/links",
		"check:binaries":        "go run ./tools/cmd/reuse go run ./tools/cmd/binaries",
		"check:suppressions":    "go run ./tools/cmd/reuse go run ./tools/cmd/suppressions",
		"check:tidy":            "go run ./tools/cmd/reuse go run ./tools/cmd/tidy -check",
		"check:swiftlint":       "go run ./tools/cmd/reuse swiftlint lint --strict --quiet --config ios/.swiftlint.yml",
		"check:swift-format":    "go run ./tools/cmd/reuse swift format lint --strict --recursive --parallel ios",
		"check:ktlint":          "go run ./tools/cmd/reuse ktlint --relative 'android/**/*.kt*' '!**/build/**' '!**/gen/**' '!**/fixtures/**'",
		"check:android":         "go run ./tools/cmd/reuse sh -c 'mise run build:core:android && go run ./tools/cmd/heavy gradle --no-daemon -p android :lint:detekt:detekt :lint:detekt:check :lint:konsist:check :app:lintDebug :media:lintDebug :core-client:test :app:testDebugUnitTest'",
		"check:core-client-ios": "go run ./tools/cmd/reuse go run ./tools/cmd/heavy swift test --package-path ios/Packages/CoreClient",
		"test:android-l3":       "go run ./tools/cmd/heavy gradle --no-daemon -p android verifyRoborazziDebug",
		"test:android-jank": "go run ./tools/cmd/heavy go run ./tools/cmd/jank -config {{vars.android_benchmark_product}} " +
			"-app {{vars.android_benchmark_apk}} -test {{vars.android_jank_apk}} -id {{vars.android_jank_id}} " +
			"-results android/benchmark/build/outputs/jank",
		"tidy":           "go run ./tools/cmd/tidy",
		"audit":          "go run ./tools/cmd/audit",
		"gate":           "go run ./tools/cmd/gate",
		"heavy":          "go run ./tools/cmd/heavy",
		"nightly":        "go run ./tools/cmd/nightly",
		"deploy:staging": "go run ./tools/cmd/deploy",
	} {
		if got := listScripts(all[name]); !slices.Equal(got, []string{run}) {
			t.Errorf("task %s runs %q; want %q", name, got, run)
		}
	}
}

// No task repeats go.work's module list: the Go checks read go.work (tools/internal/workspace). A task about one
// module, such as the server's licences, may name it.
func TestNoTaskListsTheModules(t *testing.T) {
	module := regexp.MustCompile(`^(\./)?(core|evals|server|shared|tools)(/\.\.\.)?$`)
	for name, task := range loadTasks(t) {
		named := map[string]bool{}
		for _, words := range splitCommands(listScripts(task)) {
			for _, word := range words {
				if m := module.FindStringSubmatch(word); m != nil {
					named[m[2]] = true
				}
			}
		}
		if len(named) > 1 {
			t.Errorf("task %s lists the modules itself: %q", name, listScripts(task))
		}
	}
}

// listScripts returns the shell scripts a task runs, leaving out the other tasks it runs.
func listScripts(task mise.Task) []string {
	var all []string
	for _, command := range task.Run {
		if command.Script != "" {
			all = append(all, command.Script)
		}
	}
	return all
}

// splitCommands splits shell scripts into their commands' words, a wrapper flag's quoted value one word.
func splitCommands(scripts []string) [][]string {
	var all [][]string
	for _, script := range scripts {
		for _, command := range separatorPattern.Split(script, -1) {
			words := joinQuotedValues(strings.Fields(command))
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

// joinQuotedValues joins the value of a wrapper flag that takes one (wrapperValueFlags) into one word when a quote
// holds its spaces, as heavy's -simulator 'iPhone 17' does: split at its space, the model's second word would sit where
// the wrapper's command does. Only such a value is joined. A quote elsewhere, such as sh -c's script, stays split, so
// the rules still read the commands inside it.
func joinQuotedValues(words []string) []string {
	joined := make([]string, 0, len(words))
	for i := 0; i < len(words); i++ {
		joined = append(joined, words[i])
		if !slices.Contains(wrapperValueFlags, words[i]) || i+1 == len(words) {
			continue
		}
		value := words[i+1]
		quote := value[:1]
		if quote != "'" && quote != `"` || len(value) > 1 && strings.HasSuffix(value, quote) {
			continue
		}
		for end := i + 2; end < len(words); end++ {
			if strings.HasSuffix(words[end], quote) {
				joined = append(joined, strings.Join(words[i+1:end+1], " "))
				i = end
				break
			}
		}
	}
	return joined
}

// problem is what a task rule finds in a task.
type problem struct {
	task string
	msg  string
}

// checkRunsEveryCheckTask: mise run check runs every check: task in dir, as mise's own graph of check says
// (mise.ListGraph), so that no check task quietly never runs. check depends on check:*, which mise expands to check:a
// and check:d-e but not to check:b:c or check:b/c. A second colon is the likely slip, so that message names the fix.
func checkRunsEveryCheckTask(ctx context.Context, dir string, env []string,
	tasks map[string]mise.Task) ([]problem, error) {
	runs, err := mise.ListGraph(ctx, dir, env, "check")
	if err != nil {
		return nil, err
	}
	var found []problem
	for name := range tasks {
		rest, ok := strings.CutPrefix(name, "check:")
		switch {
		case !ok || slices.Contains(runs, name):
		case strings.Contains(rest, ":"):
			found = append(found, problem{name, "is a check task that check's check:* never runs: name it with one " +
				"colon, such as check:" + strings.ReplaceAll(rest, ":", "-")})
		default:
			found = append(found, problem{name, "is a check task that mise run check never runs: check's depends " +
				"must reach it"})
		}
	}
	return found, nil
}

// taskRules hold every task; each runs on the repository's tasks and on testdata's.
var taskRules = []func(map[string]mise.Task) []problem{
	checkEmulatorsSaveNoSnapshot, checkOneLiners, checkGoTestsStopWhenHung, checkGradleVerifiesEveryDependency,
}

// checkGradleVerifiesEveryDependency: no task's gradle command loosens Gradle's dependency verification, which fails a
// build on any artifact whose sha256 android/gradle/verification-metadata.xml does not hold. The flag
// --dependency-verification (-F) makes it lenient or off; --write-verification-metadata (-M) writes whatever the run
// downloads into the metadata. The property that does the same, org.gradle.dependency.verification, is
// findLoosenedVerification's, wherever mise.toml names it.
func checkGradleVerifiesEveryDependency(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, words := range splitCommands(listScripts(task)) {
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
					found = append(found, problem{name, "loosens Gradle's dependency verification: " + word})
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

// verificationProperty is the property that makes dependency verification lenient or off, by -D, --system-prop, an
// environment variable a JVM reads (GRADLE_OPTS, JAVA_OPTS, JAVA_TOOL_OPTIONS) or a gradle.properties key, systemProp.
// prefix or not.
const verificationProperty = "org.gradle.dependency.verification"

// verificationSwitches are what build code calls or sets to switch verification off, lower-cased: a resolution
// strategy's disableDependencyVerification(), and the start parameter's dependencyVerificationMode, which settings can
// set.
var verificationSwitches = []string{"disabledependencyverification", "dependencyverificationmode", verificationProperty}

// findLoosenedVerification finds what could loosen the Android build's dependency verification in the files under root,
// beyond a gradle command's flags (checkGradleVerifiesEveryDependency): mise.toml, android/'s Gradle files and the
// metadata. It walks android/ under root, and reads mise.toml and the metadata by the path file gives each, a path from
// root.
func findLoosenedVerification(root string, file func(path string) string) ([]findings.Finding, error) {
	found, err := checkGradleFilesLoosen(root)
	if err != nil {
		return nil, err
	}
	for _, find := range []func(func(string) string) ([]findings.Finding, error){checkMiseLoosens, checkMetadataLoosens} {
		more, err := find(file)
		if err != nil {
			return nil, err
		}
		found = append(found, more...)
	}
	return found, nil
}

// makeFindingAt returns a finding at a line of a file under the root.
func makeFindingAt(file string, line int, message string) findings.Finding {
	return findings.Finding{Pos: file + ":" + strconv.Itoa(line), Message: message}
}

// checkMiseLoosens: mise.toml names verificationProperty nowhere. It reads the text, so a run line, [env] and a task's
// env table count alike, whichever variable carries it.
func checkMiseLoosens(file func(string) string) ([]findings.Finding, error) {
	src, err := os.ReadFile(file("mise.toml"))
	if err != nil {
		return nil, err
	}
	var found []findings.Finding
	for i, line := range strings.Split(string(src), "\n") {
		if strings.Contains(line, verificationProperty) {
			found = append(found, makeFindingAt("mise.toml", i+1, "names "+verificationProperty+", which a task's flags or "+
				"environment would pass to Gradle: leave dependency verification strict"))
		}
	}
	return found, nil
}

// androidFile is a file that configures the Android build: its path from the root, slash-separated, its lines, and
// whether it is a gradle.properties rather than build code.
type androidFile struct {
	rel        string
	lines      []string
	properties bool
}

// readAndroidBuild returns each file under root's android/ that configures the build: every gradle.properties, and
// every build code file, each .kts or .gradle script and build-logic's Kotlin and Java, which runs in the build as a
// script does. What Gradle writes under build/, .gradle/ and .kotlin/ is not code anyone reviews.
func readAndroidBuild(root string) ([]androidFile, error) {
	var files []androidFile
	err := filepath.WalkDir(filepath.Join(root, "android"), func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() && slices.Contains([]string{"build", ".gradle", ".kotlin"}, entry.Name()) {
			return filepath.SkipDir
		}
		rel, err := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
		properties := entry.Name() == "gradle.properties"
		code := strings.HasSuffix(rel, ".kts") || strings.HasSuffix(rel, ".gradle") ||
			(strings.HasPrefix(rel, "android/build-logic/") && (strings.HasSuffix(rel, ".kt") || strings.HasSuffix(rel, ".java")))
		if err != nil || entry.IsDir() || !properties && !code {
			return err
		}
		src, err := os.ReadFile(path)
		files = append(files, androidFile{rel: rel, lines: strings.Split(string(src), "\n"), properties: properties})
		return err
	})
	return files, err
}

// checkGradleFilesLoosen: under android/ (readAndroidBuild), no gradle.properties sets a key that ends in
// verificationProperty, and no build code names a verificationSwitches entry.
func checkGradleFilesLoosen(root string) ([]findings.Finding, error) {
	files, err := readAndroidBuild(root)
	if err != nil {
		return nil, err
	}
	var found []findings.Finding
	for _, file := range files {
		for i, line := range file.lines {
			key, set := readPropertyKey(line)
			if file.properties && set && strings.HasSuffix(key, verificationProperty) {
				found = append(found, makeFindingAt(file.rel, i+1, "sets "+key+", which makes dependency verification lenient "+
					"or off: leave it strict"))
			}
			for _, name := range verificationSwitches {
				if !file.properties && strings.Contains(strings.ToLower(line), name) {
					found = append(found, makeFindingAt(file.rel, i+1, "switches dependency verification in build code ("+name+
						"): leave it strict"))
				}
			}
		}
	}
	return found, nil
}

// readPropertyKey returns the key a gradle.properties line sets, and false for a line that sets none: a comment, which
// starts with # or !, or a blank line.
func readPropertyKey(line string) (string, bool) {
	key := strings.TrimSpace(line)
	if end := strings.IndexAny(key, "=: \t"); end >= 0 {
		key = key[:end]
	}
	return key, key != "" && !strings.ContainsAny(key[:1], "#!")
}

// checkMetadataLoosens: the metadata's configuration is the reviewed one. Comments, blank lines and indentation change
// nothing Gradle does.
func checkMetadataLoosens(file func(string) string) ([]findings.Finding, error) {
	const metadata = "android/gradle/verification-metadata.xml"
	src, err := os.ReadFile(file(metadata))
	if err != nil {
		return nil, err
	}
	text := string(src)
	start, end := strings.Index(text, "<configuration>"), strings.Index(text, "</configuration>")
	if strings.Count(text, "<configuration") != 1 || start < 0 || end < start {
		return []findings.Finding{makeFindingAt(metadata, 1, "has not one <configuration> block")}, nil
	}
	var lines []string
	for _, line := range strings.Split(xmlComment.ReplaceAllString(text[start+len("<configuration>"):end], ""), "\n") {
		if line = strings.TrimSpace(line); line != "" {
			lines = append(lines, line)
		}
	}
	if slices.Equal(lines, reviewedVerification) {
		return nil, nil
	}
	return []findings.Finding{makeFindingAt(metadata, strings.Count(text[:start], "\n")+1,
		"configures dependency verification other than as reviewed: "+strings.Join(reviewedVerification, ""))}, nil
}

// checkGoTestsStopWhenHung: every go test a task runs passes -timeout, a stop for hung tests, whether the task runs it
// or a wrapper it runs does, as tools/cmd/work runs it once per tested build. Without one, a test that waits on what
// never comes holds the run for go test's default 10 minutes. It is no budget: RFC 9.1's budgets are measured. The
// gate and the nightly run go test only through tasks.
func checkGoTestsStopWhenHung(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, words := range splitCommands(listScripts(task)) {
			at := -1
			for i := range len(words) - 1 {
				if filepath.Base(words[i]) == "go" && words[i+1] == "test" {
					at = i
					break
				}
			}
			if at < 0 {
				continue
			}
			words = words[at:]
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

// heavyPrograms are the programs whose run is a heavy job, as their first word names them: each takes the Mac's cores
// and gigabytes of its memory, and what does not fit in memory goes to swap, on the builds' disk.
var heavyPrograms = []string{"gradle", "gradlew", "xcodebuild", "emulator", "gomobile"}

// heavyPairs are a program and the subcommand that makes its run a heavy job: go test, as check:test runs it over the
// workspace, and a Swift package's build.
var heavyPairs = [][2]string{{"go", "test"}, {"swift", "test"}, {"swift", "build"}}

// heavyTools are our tools that run a heavy job themselves, out of the task's words, as go run names them:
// tools/cmd/uncached runs go test, and tools/cmd/jank Gradle.
var heavyTools = []string{"/tools/cmd/uncached", "/tools/cmd/jank"}

// checkHeavyJobsTakeASlot: every heavy job a task runs runs through tools/cmd/heavy, which waits for one of the
// machine's slots and for the disk's floor, so six builders queue their builds instead of filling the disk. A heavy
// program counts where a program sits: a command's first word, or the word after --, as in mise exec -- gradle;
// elsewhere it is an argument, such as the package go build -o bin/ golang.org/x/mobile/cmd/gomobile builds. A heavy
// pair counts anywhere, as a wrapper runs it, and so does go run of a heavy tool. vars is [vars] as mise renders it
// (mise.ReadVars): a task's {{vars.NAME}} counts as the command it names.
func checkHeavyJobsTakeASlot(vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		var lines []string
		for _, script := range listScripts(task) {
			lines = append(lines, renderTemplate(script, varsReference, vars))
		}
		for _, words := range splitCommands(lines) {
			heavy := -1
			for i, word := range words {
				if isProgramPosition(words, i) && slices.Contains(heavyPrograms, filepath.Base(strings.Trim(word, `'"`))) {
					heavy = i
					break
				}
			}
			for i := range len(words) - 1 {
				if slices.Contains(heavyPairs, [2]string{filepath.Base(words[i]), words[i+1]}) && heavy < 0 {
					heavy = i
				}
			}
			for i := range len(words) - 2 {
				if filepath.Base(words[i]) == "go" && words[i+1] == "run" && heavy < 0 &&
					slices.ContainsFunc(heavyTools, func(tool string) bool { return strings.HasSuffix(words[i+2], tool) }) {
					heavy = i
				}
			}
			wrapper := slices.IndexFunc(words, func(word string) bool { return strings.HasSuffix(word, "/tools/cmd/heavy") })
			if heavy >= 0 && (wrapper < 0 || wrapper > heavy) {
				found = append(found, problem{name, "runs a heavy job outside a slot: write go run ./tools/cmd/heavy " +
					strings.Join(words[heavy:], " ")})
			}
		}
	}
	return found
}

// wrappers are our tools that run the command after their flags: heavy in a slot, reuse unless a pass answers, and
// work over the workspace's modules or builds.
var wrappers = []string{"/tools/cmd/heavy", "/tools/cmd/reuse", "/tools/cmd/work"}

// wrapperValueFlags are the wrappers' flags that take a value, which sits between the flag and the command.
var wrapperValueFlags = []string{"-base", "--base", "-simulator", "--simulator", "-part", "--part"}

// isProgramPosition reports whether words[i] sits where a command's program does: first; after --; after a wrapper
// (wrappers) past its flags; or first in the script sh -c runs, its quote trimmed.
func isProgramPosition(words []string, i int) bool {
	if i == 0 || words[i-1] == "--" {
		return true
	}
	if words[i-1] == "-c" && i >= 2 && slices.Contains([]string{"sh", "bash"}, filepath.Base(words[i-2])) {
		return true
	}
	for at := i - 1; at >= 0; {
		switch {
		case at >= 1 && slices.Contains(wrapperValueFlags, words[at-1]):
			at -= 2
		case strings.HasPrefix(words[at], "-"):
			at--
		default:
			return slices.ContainsFunc(wrappers, func(wrapper string) bool { return strings.HasSuffix(words[at], wrapper) })
		}
	}
	return false
}

// checkEmulatorsSaveNoSnapshot: every task that starts an emulator passes -no-snapshot. An AVD with
// fastboot.forceFastBoot=yes (telephone-capture-36) otherwise saves a new 3.8 GB snapshot each time it exits. The
// emulator is a heavy job, so it is a later word of tools/cmd/heavy's command.
func checkEmulatorsSaveNoSnapshot(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, words := range splitCommands(listScripts(task)) {
			at := slices.IndexFunc(words, func(word string) bool { return filepath.Base(word) == "emulator" })
			if at >= 0 && !slices.Contains(words[at+1:], "-no-snapshot") {
				words = words[at:]
				found = append(found, problem{name,
					fmt.Sprintf("starts an emulator without -no-snapshot: %s", strings.Join(words, " "))})
			}
		}
	}
	return found
}

// checkOneLiners: tasks are one-liners. Any logic is a tested Go program in tools/, never a file, whether mise.toml
// names it or it sits in a task folder, nor a script of several lines.
func checkOneLiners(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		if task.File != "" {
			found = append(found, problem{name, "runs a file, " + task.File + ": write the logic as a tested Go " +
				"program in tools/"})
		}
		for _, script := range listScripts(task) {
			if strings.Contains(strings.TrimSpace(script), "\n") {
				found = append(found, problem{name, "runs a multi-line script: write the logic as a tested Go " +
					"program in tools/"})
			}
		}
	}
	return found
}

// varsRules hold every task, reading its run lines and env table with [vars] filled in; each runs on the repository's
// tasks and on testdata's.
var varsRules = []func(vars map[string]string, tasks map[string]mise.Task) []problem{
	checkHeavyJobsTakeASlot, checkVarsFilledIn, checkAppBuildsReadTheirServer, checkJourneyInstallsAreChecked,
}

// varsReference is a template a task's run line or env value names [vars] by, which mise renders when the task runs.
var varsReference = regexp.MustCompile(`\{\{\s*vars\.(\w+)\s*\}\}`)

// varsWord is vars as a word of a template, as a template names [vars].
var varsWord = regexp.MustCompile(`\bvars\b`)

// findVarsTemplates returns the templates in text that name vars (varsWord): one with a filter, an index or a test,
// which varsReference does not fill in. A template is an expression ({{ }}) or a statement ({% %}), from its open to
// its close outside its strings, which Tera quotes with ", ' or `; one with no close runs to text's end.
func findVarsTemplates(text string) []string {
	var found []string
	for {
		open := strings.Index(text, "{{")
		if statement := strings.Index(text, "{%"); statement >= 0 && (open < 0 || statement < open) {
			open = statement
		}
		if open < 0 {
			return found
		}
		end := findTemplateEnd(text, open)
		if template := text[open:end]; varsWord.MatchString(template) {
			found = append(found, template)
		}
		text = text[end:]
	}
}

// findTemplateEnd returns where the template that opens at open in text ends: after its close, }} or %} as it opened,
// outside its strings; or text's end when it has none.
func findTemplateEnd(text string, open int) int {
	closer := "}}"
	if text[open+1] == '%' {
		closer = "%}"
	}
	quote := byte(0)
	for i := open + 2; i < len(text); i++ {
		switch c := text[i]; {
		case quote != 0:
			if c == quote {
				quote = 0
			}
		case c == '"' || c == '\'' || c == '`':
			quote = c
		case strings.HasPrefix(text[i:], closer):
			return i + len(closer)
		}
	}
	return len(text)
}

// renderTemplate returns text with each of reference's templates in it filled in from values by the name it captures.
func renderTemplate(text string, reference *regexp.Regexp, values map[string]string) string {
	return reference.ReplaceAllStringFunc(text, func(ref string) string {
		return values[reference.FindStringSubmatch(ref)[1]]
	})
}

// checkVarsFilledIn: every template a task's env table or run lines name [vars] by is one the rules fill in,
// {{vars.NAME}} (varsReference). The rules that read a run line, checkHeavyJobsTakeASlot and
// checkAppBuildsReadTheirServer, read it with those filled in from vars, [vars] as mise renders it (mise.ReadVars); a
// template naming vars that is left after that could hide a command or a flag, so it is a problem of its own, and the
// rules fail closed rather than miss what it holds.
func checkVarsFilledIn(vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, text := range append(slices.Clone(task.Env), listScripts(task)...) {
			for _, left := range findVarsTemplates(renderTemplate(text, varsReference, vars)) {
				found = append(found, problem{name, "names [vars] in a template the rule cannot fill in, " + left +
					": write {{vars.NAME}}"})
			}
		}
	}
	return found
}

// envReference is a template a task's env value names [env] by, which mise renders when the task runs.
var envReference = regexp.MustCompile(`\{\{\s*env\.(\w+)\s*\}\}`)

// checkServerStaysTLS: [env]'s TELEPHONE_SERVER is https, and only a dev:* task overrides it in its env table, and only
// to the local server at loopback, by name or by address. An Android device reaches this Mac's loopback through adb
// reverse, as dev:android sets up; the emulator's alias for it, 10.0.2.2, is on a phone whichever host on its network
// has that address. The core trusts the URL Start is given (RFC 8.3), and its net/http is outside both iOS's App
// Transport Security and Android's cleartext policy. tools/cmd/product reads what a task's build carries
// (checkAppBuildsReadTheirServer); this rule and checkAppsTakeTheirInputs hold the inputs too, so a build no task reads,
// Xcode's or Android Studio's Run or a gradle command through mise run heavy, takes no other server from this
// repository. A run line sets TELEPHONE_SERVER for no task, dev ones included (checkAppBuildsReadTheirServer). env is
// [env] as mise renders it (mise.ReadEnv), and renders the dev tasks' references to it. vars is [vars] as mise renders
// it (mise.ReadVars), and fills in each task's references to it before its env table is read, so a URL in [vars] counts
// in each task that names it (checkVarsFilledIn). A problem with [env] names no task.
func checkServerStaysTLS(env, vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	if u, err := url.Parse(env[serverVariable]); err != nil || u.Scheme != "https" || u.Host == "" {
		found = append(found, problem{"", fmt.Sprintf("[env]'s %s, %s, is not https", serverVariable,
			env[serverVariable])})
	}
	for name, task := range tasks {
		for _, entry := range task.Env {
			value, ok := strings.CutPrefix(renderTemplate(entry, varsReference, vars), serverVariable+"=")
			switch {
			case !ok:
			case !strings.HasPrefix(name, "dev:"):
				found = append(found, problem{name, "overrides " + serverVariable + ": only a dev:* task may, " +
					"to the local server"})
			case !isLocal(renderTemplate(value, envReference, env)):
				found = append(found, problem{name, "points " + serverVariable + " at " + value + ": a dev task " +
					"points it at this Mac's loopback alone"})
			}
		}
	}
	return found
}

// isLocal reports whether raw is a URL of loopback, by name or by address.
func isLocal(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return false
	}
	if u.Hostname() == "localhost" {
		return true
	}
	addr, err := netip.ParseAddr(u.Hostname())
	return err == nil && addr.Unmap().IsLoopback()
}

// coreProperty is the Gradle property by which a journey build picks the replay core (core-binding's
// build.gradle.kts), which only the journey tasks pass.
const coreProperty = "telephone.core"

// serverScript is the Android app's build script, the one file of the Android build that may name an appInput's field.
const serverScript = "android/app/build.gradle.kts"

// appInput is a value mise.toml hands each app's build through its environment, and where each build takes it: the
// Info.plist key ios/project.yml sets, and the BuildConfig field of the Android build, whose only lines are lines, in
// serverScript, described as reading.
type appInput struct {
	variable string
	plistKey string
	field    string
	lines    []string
	reading  string
	// emptyInRelease: ios/project.yml sets variable to "" for the Release configuration, as Android's release field
	// holds "", since a build setting outranks the environment an xcodebuild run outside mise may carry it in.
	emptyInRelease bool
}

// appInputs are the server the core talks to, which BuildConfig holds in one field in defaultConfig, and the local dev
// server's sign-in key, which only a debug build reads from the environment: a release build, the benchmark build the
// application convention makes from it included, holds none.
var appInputs = []appInput{
	{
		variable: serverVariable, plistKey: "TelephoneServer", field: "SERVER_URL",
		lines:   []string{`buildConfigField("String", "SERVER_URL", quoteInput("` + serverVariable + `"))`},
		reading: "the one field that reads " + serverVariable + " alone",
	},
	{
		variable: devKeyVariable, plistKey: "TelephoneDevSignInKey", field: "DEV_SIGN_IN_KEY",
		lines: []string{
			`val devKey = providers.environmentVariable("` + devKeyVariable + `").orElse("").get()`,
			`buildConfigField("String", "DEV_SIGN_IN_KEY", "\"$devKey\"")`,
			`buildConfigField("String", "DEV_SIGN_IN_KEY", "\"\"")`,
		},
		reading:        "the debug field that reads " + devKeyVariable + " alone, or the release field's empty value",
		emptyInRelease: true,
	},
}

// checkAppsTakeTheirInputs: each app's build takes each appInput from its variable alone, so a literal in it can't put
// a build on plain http past checkServerStaysTLS, or a key past checkDevKeyStaysLocal, in a build no task reads. In
// ios/project.yml every plistKey, the Info.plist key the app reads, is exactly $(variable), and nothing sets variable,
// which xcodebuild would take as a build setting, but for an emptyInRelease variable's "" in Release, which it must. In the Android build's code (readAndroidBuild) each line that names
// field is one of its lines, in serverScript: a field that build-logic's conventions set on a build type or a variant
// would override the app's. No gradle.properties sets coreProperty, which picks the replay core for a journey build
// alone. It reads project.yml by the path file gives it, a path from root, and walks android/ under root.
func checkAppsTakeTheirInputs(root string, file func(path string) string) ([]findings.Finding, error) {
	src, err := os.ReadFile(file("ios/project.yml"))
	if err != nil {
		return nil, err
	}
	var project yaml.Node
	if err := yaml.Unmarshal(src, &project); err != nil {
		return nil, fmt.Errorf("ios/project.yml: %w", err)
	}
	files, err := readAndroidBuild(root)
	if err != nil {
		return nil, err
	}
	var found []findings.Finding
	for _, input := range appInputs {
		projectFound, emptied := checkProjectInput(&project, input, nil)
		found = append(found, projectFound...)
		if input.emptyInRelease && !emptied {
			found = append(found, makeFindingAt("ios/project.yml", 1, "sets "+input.variable+` to "" under no `+
				"settings.configs.Release, so a Release build takes it from the environment"))
		}
		for _, f := range files {
			for i, line := range f.lines {
				if !f.properties && strings.Contains(line, input.field) &&
					(f.rel != serverScript || !slices.Contains(input.lines, strings.TrimSpace(line))) {
					found = append(found, makeFindingAt(f.rel, i+1, "names "+input.field+" but in "+input.reading+
						", in "+serverScript+": "+strings.Join(input.lines, " or ")))
				}
			}
		}
	}
	for _, f := range files {
		for i, line := range f.lines {
			// By its suffix, as a system property (systemProp.org.gradle.project.) sets a project property too.
			if key, set := readPropertyKey(line); f.properties && set && strings.HasSuffix(key, coreProperty) {
				found = append(found, makeFindingAt(f.rel, i+1, "sets "+key+", which only a journey task gives "+
					"(-P"+coreProperty+"=replay): set here, it would link every Android build to the replay core"))
			}
		}
	}
	return found, nil
}

// checkProjectInput finds, under node of ios/project.yml, each of input's plistKey other than $(variable) and each
// variable key, but for variable set to "" under settings.configs.Release when input is emptyInRelease, which it
// reports it found. keys is the path of mapping keys from the document to node.
func checkProjectInput(node *yaml.Node, input appInput, keys []string) (found []findings.Finding, emptied bool) {
	want := "$(" + input.variable + ")"
	if node.Kind != yaml.MappingNode {
		for _, child := range node.Content {
			childFound, childEmptied := checkProjectInput(child, input, keys)
			found, emptied = append(found, childFound...), emptied || childEmptied
		}
		return found, emptied
	}
	for pair := range slices.Chunk(node.Content, 2) {
		key, value := pair[0], pair[1]
		switch {
		case key.Value == input.plistKey && (value.Kind != yaml.ScalarNode || value.Value != want):
			found = append(found, makeFindingAt("ios/project.yml", key.Line, "sets "+input.plistKey+" to "+
				value.Value+": an app takes it from "+want+" alone"))
		case key.Value == input.variable && input.emptyInRelease && value.ShortTag() == "!!str" &&
			value.Value == "" && isReleaseSettings(keys):
			emptied = true
		case key.Value == input.variable:
			found = append(found, makeFindingAt("ios/project.yml", key.Line, "sets "+input.variable+", which "+
				"mise.toml's [env] and a dev task alone set"))
		}
		childFound, childEmptied := checkProjectInput(value, input, append(slices.Clip(keys), key.Value))
		found, emptied = append(found, childFound...), emptied || childEmptied
	}
	return found, emptied
}

// isReleaseSettings reports whether keys ends in settings.configs.Release, the build settings XcodeGen gives the
// Release configuration alone.
func isReleaseSettings(keys []string) bool {
	return len(keys) >= 3 && slices.Equal(keys[len(keys)-3:], []string{"settings", "configs", "Release"})
}

func TestTasksKeepTheRules(t *testing.T) {
	all := loadTasks(t)
	vars, err := mise.ReadVars(t.Context(), fixture.FindRepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, rule := range taskRules {
		for _, p := range rule(all) {
			t.Errorf("task %s %s", p.task, p.msg)
		}
	}
	for _, rule := range varsRules {
		for _, p := range rule(vars, all) {
			t.Errorf("task %s %s", p.task, p.msg)
		}
	}
}

// Dependency verification stays strict, as reviewed: strict mode fails a build on an artifact that changed, and this
// stops a change that loosens the check itself. A gradle command's flags could (checkGradleVerifiesEveryDependency),
// and so could mise.toml's environment, a gradle.properties, build code or the metadata's configuration
// (findLoosenedVerification). It reads mise.toml and the metadata through fixture.FindOutside, and walks android/ at
// the repository's root.
func TestDependencyVerificationStaysStrict(t *testing.T) {
	outside := func(path string) string { return fixture.FindOutside(t, path) }
	found, err := findLoosenedVerification(fixture.FindRepositoryRoot(t), outside)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range found {
		t.Errorf("%s: %s", f.Pos, f.Message)
	}
}

// The rules report each bad task in testdata, as mise reads it, at its header's # want mark, and each loosening
// in its android/ at its line's, and nothing else.
func TestTaskRulesOnTheFixture(t *testing.T) {
	lint := func(dir string) ([]findings.Finding, error) {
		all, err := mise.ListTasks(t.Context(), dir, mise.MakeIsolated(dir))
		if err != nil {
			return nil, err
		}
		lines := countHeaders(t, filepath.Join(dir, "mise.toml"))
		file := func(path string) string { return filepath.Join(dir, filepath.FromSlash(path)) }
		found, err := findLoosenedVerification(dir, file)
		if err != nil {
			return nil, err
		}
		apps, err := checkAppsTakeTheirInputs(dir, file)
		if err != nil {
			return nil, err
		}
		found = append(found, apps...)
		problems, err := checkRunsEveryCheckTask(t.Context(), dir, mise.MakeIsolated(dir), all)
		if err != nil {
			return nil, err
		}
		env, err := mise.ReadEnv(t.Context(), dir, mise.MakeIsolated(dir))
		if err != nil {
			return nil, err
		}
		vars, err := mise.ReadVars(t.Context(), dir, mise.MakeIsolated(dir))
		if err != nil {
			return nil, err
		}
		ids, err := checkAppIDsHeld(vars, file)
		if err != nil {
			return nil, err
		}
		found = append(found, ids...)
		problems = append(problems, checkServerStaysTLS(env, vars, all)...)
		problems = append(problems, checkDevKeyStaysLocal(env, vars, all)...)
		for _, rule := range varsRules {
			problems = append(problems, rule(vars, all)...)
		}
		for _, rule := range taskRules {
			problems = append(problems, rule(all)...)
		}
		for _, p := range problems {
			found = append(found, findings.Finding{Pos: "mise.toml:" + strconv.Itoa(lines[p.task]), Message: p.msg})
		}
		return found, nil
	}
	fixture.Lint(t, "testdata", driver.HashMark, nil, lint)
}

// countHeaders returns the line of each task's [tasks.<name>] header in a mise.toml, where its marks sit, and, under
// "", the [env] header's, where a problem that names no task sits: mise reads the tasks, and says nothing of lines.
func countHeaders(t *testing.T, path string) map[string]int {
	t.Helper()
	src, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines := map[string]int{}
	for i, line := range strings.Split(string(src), "\n") {
		if strings.HasPrefix(line, "[env]") {
			lines[""] = i + 1
		}
		if name, ok := strings.CutPrefix(line, "[tasks."); ok {
			name, _, _ = strings.Cut(name, "]")
			lines[strings.Trim(name, `"`)] = i + 1
		}
	}
	return lines
}

func TestCommands(t *testing.T) {
	got := splitCommands([]string{"A=1 emulator -avd x -no-snapshot && adb wait", "emulator -avd y"})
	want := [][]string{{"emulator", "-avd", "x", "-no-snapshot"}, {"adb", "wait"}, {"emulator", "-avd", "y"}}
	if !slices.EqualFunc(got, want, slices.Equal) {
		t.Fatalf("commands = %q; want %q", got, want)
	}
}
