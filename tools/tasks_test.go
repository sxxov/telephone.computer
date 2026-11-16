package tools_test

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

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

var separator = regexp.MustCompile(`&&|\|\||;|\|`)

// tasks reads the repository's tasks through mise, which reads mise.toml (fixture.Outside).
func tasks(t *testing.T) map[string]mise.Task {
	t.Helper()
	fixture.Outside(t, "mise.toml")
	all, err := mise.Tasks(t.Context(), fixture.RepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	return all
}

// Every tool that guards a merge is switched on: mise run check runs every check: task (checkRunsEveryCheckTask), each
// task below runs its tool or its tests, a heavy one in a slot (tools/heavy), and the gate, the nightly, the audit and
// heavy itself are tasks. deploy:staging runs
// tools/deploy, which ships main's commit alone, never a bare fly deploy of the folder it runs in.
func TestEveryCheckIsSwitchedOn(t *testing.T) {
	all := tasks(t)
	missed, err := checkRunsEveryCheckTask(t.Context(), fixture.RepositoryRoot(t), nil, all)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range missed {
		t.Errorf("task %s %s", p.task, p.msg)
	}
	for name, run := range map[string]string{
		"check:fmt":             "go run ./tools/cmd/work golangci-lint fmt --diff {modules}",
		"check:lint":            "go run ./tools/cmd/work -configurations golangci-lint run --allow-serial-runners {patterns}",
		"check:vet":             "go vet work",
		"check:test":            "go run ./tools/heavy go run ./tools/cmd/work -tested go test -timeout=2m {patterns}",
		"check:test-loaded":     "go run ./tools/heavy go run ./tools/uncached -timeout=2m",
		"test:race":             "go run ./tools/heavy go run ./tools/cmd/work -tested go test -race -count=1 -timeout=10m {patterns}",
		"check:analyzers":       "go run ./tools/cmd/analyze",
		"check:analyzers-v1":    "go run ./tools/cmd/analyze -v1",
		"check:audit":           "go run ./tools/cmd/audit",
		"check:links":           "go run ./tools/links",
		"check:binaries":        "go run ./tools/binaries",
		"check:suppressions":    "go run ./tools/suppressions",
		"check:tidy":            "go run ./tools/tidy -check",
		"check:swiftlint":       "swiftlint lint --strict --quiet --config ios/.swiftlint.yml",
		"check:swift-format":    "swift format lint --strict --recursive --parallel ios",
		"check:ktlint":          "ktlint --relative 'android/**/*.kt*' '!**/build/**' '!**/gen/**' '!**/fixtures/**'",
		"check:android":         "go run ./tools/heavy gradle --no-daemon -p android :lint:detekt:detekt :lint:detekt:check :lint:konsist:check :app:lintDebug :core-client:test :app:testDebugUnitTest",
		"check:core-client-ios": "go run ./tools/heavy swift test --package-path ios/Packages/CoreClient",
		"test:android-l3":       "go run ./tools/heavy gradle --no-daemon -p android verifyRoborazziDebug",
		"test:android-jank": "go run ./tools/heavy go run ./tools/jank -config {{vars.android_benchmark_product}} " +
			"-app {{vars.android_benchmark_apk}} -test {{vars.android_jank_apk}} -id {{vars.android_jank_id}} " +
			"-results android/benchmark/build/outputs/jank",
		"tidy":           "go run ./tools/tidy",
		"audit":          "go run ./tools/cmd/audit",
		"gate":           "go run ./tools/gate",
		"heavy":          "go run ./tools/heavy",
		"nightly":        "go run ./tools/nightly",
		"deploy:staging": "go run ./tools/deploy",
	} {
		if got := scripts(all[name]); !slices.Equal(got, []string{run}) {
			t.Errorf("task %s runs %q; want %q", name, got, run)
		}
	}
}

// No task repeats go.work's module list: the Go checks read go.work (tools/workspace). A task about one module, such
// as the server's licences, may name it.
func TestNoTaskListsTheModules(t *testing.T) {
	module := regexp.MustCompile(`^(\./)?(core|evals|server|shared|tools)(/\.\.\.)?$`)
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

// checkRunsEveryCheckTask: mise run check runs every check: task in dir, as mise's own graph of check says
// (mise.Graph), so that no check task quietly never runs. check depends on check:*, which mise expands to check:a and
// check:d-e but not to check:b:c or check:b/c. A second colon is the likely slip, so that message names the fix.
func checkRunsEveryCheckTask(ctx context.Context, dir string, env []string,
	tasks map[string]mise.Task) ([]problem, error) {
	runs, err := mise.Graph(ctx, dir, env, "check")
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

// taskRules hold every task; each runs on the repository's tasks and on testdata/tasks's.
var taskRules = []func(map[string]mise.Task) []problem{
	emulatorsSaveNoSnapshot, oneLiners, goTestsStopWhenHung, gradleVerifiesEveryDependency,
}

// gradleVerifiesEveryDependency: no task's gradle command loosens Gradle's dependency verification, which fails a build
// on any artifact whose sha256 android/gradle/verification-metadata.xml does not hold. The flag --dependency-verification
// (-F) makes it lenient or off; --write-verification-metadata (-M) writes whatever the run downloads into the metadata.
// The property that does the same, org.gradle.dependency.verification, is verificationLoosened's, wherever mise.toml
// names it.
func gradleVerifiesEveryDependency(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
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

// verificationLoosened finds what could loosen the Android build's dependency verification in the files under root,
// beyond a gradle command's flags (gradleVerifiesEveryDependency): mise.toml, android/'s Gradle files and the metadata.
// It walks android/ under root, and reads mise.toml and the metadata by the path file gives each, a path from root.
func verificationLoosened(root string, file func(path string) string) ([]baselines.Finding, error) {
	found, err := gradleFilesLoosen(root)
	if err != nil {
		return nil, err
	}
	for _, find := range []func(func(string) string) ([]baselines.Finding, error){miseLoosens, metadataLoosens} {
		more, err := find(file)
		if err != nil {
			return nil, err
		}
		found = append(found, more...)
	}
	return found, nil
}

// at is a finding at a line of a file under the root.
func at(file string, line int, message string) baselines.Finding {
	return baselines.Finding{Pos: file + ":" + strconv.Itoa(line), Message: message}
}

// miseLoosens: mise.toml names verificationProperty nowhere. It reads the text, so a run line, [env] and a task's env
// table count alike, whichever variable carries it.
func miseLoosens(file func(string) string) ([]baselines.Finding, error) {
	src, err := os.ReadFile(file("mise.toml"))
	if err != nil {
		return nil, err
	}
	var found []baselines.Finding
	for i, line := range strings.Split(string(src), "\n") {
		if strings.Contains(line, verificationProperty) {
			found = append(found, at("mise.toml", i+1, "names "+verificationProperty+", which a task's flags or "+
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

// androidBuild is each file under root's android/ that configures the build: every gradle.properties, and every
// build code file, each .kts or .gradle script and build-logic's Kotlin and Java, which runs in the build as a script
// does. What Gradle writes under build/, .gradle/ and .kotlin/ is not code anyone reviews.
func androidBuild(root string) ([]androidFile, error) {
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

// gradleFilesLoosen: under android/ (androidBuild), no gradle.properties sets a key that ends in verificationProperty,
// and no build code names a verificationSwitches entry.
func gradleFilesLoosen(root string) ([]baselines.Finding, error) {
	files, err := androidBuild(root)
	if err != nil {
		return nil, err
	}
	var found []baselines.Finding
	for _, file := range files {
		for i, line := range file.lines {
			key := strings.TrimSpace(line)
			if end := strings.IndexAny(key, "=: \t"); end >= 0 {
				key = key[:end]
			}
			// A key, not a comment, which starts with # or !.
			if file.properties && strings.HasSuffix(key, verificationProperty) && !strings.ContainsAny(key[:1], "#!") {
				found = append(found, at(file.rel, i+1, "sets "+key+", which makes dependency verification lenient "+
					"or off: leave it strict"))
			}
			for _, name := range verificationSwitches {
				if !file.properties && strings.Contains(strings.ToLower(line), name) {
					found = append(found, at(file.rel, i+1, "switches dependency verification in build code ("+name+
						"): leave it strict"))
				}
			}
		}
	}
	return found, nil
}

// metadataLoosens: the metadata's configuration is the reviewed one. Comments, blank lines and indentation change
// nothing Gradle does.
func metadataLoosens(file func(string) string) ([]baselines.Finding, error) {
	const metadata = "android/gradle/verification-metadata.xml"
	src, err := os.ReadFile(file(metadata))
	if err != nil {
		return nil, err
	}
	text := string(src)
	start, end := strings.Index(text, "<configuration>"), strings.Index(text, "</configuration>")
	if strings.Count(text, "<configuration") != 1 || start < 0 || end < start {
		return []baselines.Finding{at(metadata, 1, "has not one <configuration> block")}, nil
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
	return []baselines.Finding{at(metadata, strings.Count(text[:start], "\n")+1,
		"configures dependency verification other than as reviewed: "+strings.Join(reviewedVerification, ""))}, nil
}

// goTestsStopWhenHung: every go test a task runs passes -timeout, a stop for hung tests, whether the task runs it or a
// wrapper it runs does, as tools/cmd/work runs it once per tested build. Without one, a test that waits on what never
// comes holds the run for go test's default 10 minutes. It is no budget: RFC 9.1's budgets are measured. The gate and
// the nightly run go test only through tasks.
func goTestsStopWhenHung(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, words := range commands(scripts(task)) {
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
// tools/uncached runs go test, and tools/jank Gradle.
var heavyTools = []string{"/tools/uncached", "/tools/jank"}

// heavyJobsTakeASlot: every heavy job a task runs runs through tools/heavy, which waits for one of the machine's slots
// and for the disk's floor, so six builders queue their builds instead of filling the disk. A heavy program counts
// where a program sits: a command's first word, or the word after --, as in mise exec -- gradle; elsewhere it is an
// argument, such as the package go build -o bin/ golang.org/x/mobile/cmd/gomobile builds. A heavy pair counts
// anywhere, as a wrapper runs it, and so does go run of a heavy tool. vars is [vars] as mise renders it (mise.Vars): a
// task's {{vars.NAME}} counts as the command it names.
func heavyJobsTakeASlot(vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		var lines []string
		for _, script := range scripts(task) {
			lines = append(lines, rendered(script, varsReference, vars))
		}
		for _, words := range commands(lines) {
			heavy := -1
			for i, word := range words {
				if (i == 0 || words[i-1] == "--" || strings.HasSuffix(words[i-1], "/tools/heavy")) &&
					slices.Contains(heavyPrograms, filepath.Base(word)) {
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
			wrapper := slices.IndexFunc(words, func(word string) bool { return strings.HasSuffix(word, "/tools/heavy") })
			if heavy >= 0 && (wrapper < 0 || wrapper > heavy) {
				found = append(found, problem{name, "runs a heavy job outside a slot: write go run ./tools/heavy " +
					strings.Join(words[heavy:], " ")})
			}
		}
	}
	return found
}

// emulatorsSaveNoSnapshot: every task that starts an emulator passes -no-snapshot. An AVD with
// fastboot.forceFastBoot=yes (telephone-capture-36) otherwise saves a new 3.8 GB snapshot each time it exits. The
// emulator is a heavy job, so it is a later word of tools/heavy's command.
func emulatorsSaveNoSnapshot(tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, words := range commands(scripts(task)) {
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

// varsRules hold every task, reading its run lines and env table with [vars] filled in; each runs on the repository's
// tasks and on testdata/tasks's.
var varsRules = []func(vars map[string]string, tasks map[string]mise.Task) []problem{
	heavyJobsTakeASlot, varsFilledIn, appBuildsReadTheirServer,
}

// varsReference is a template a task's run line or env value names [vars] by, which mise renders when the task runs.
var varsReference = regexp.MustCompile(`\{\{\s*vars\.(\w+)\s*\}\}`)

// varsWord is vars as a word of a template, as a template names [vars].
var varsWord = regexp.MustCompile(`\bvars\b`)

// varsTemplates are the templates in text that name vars (varsWord): one with a filter, an index or a test, which
// varsReference does not fill in. A template is an expression ({{ }}) or a statement ({% %}), from its open to its
// close outside its strings, which Tera quotes with ", ' or `; one with no close runs to text's end.
func varsTemplates(text string) []string {
	var found []string
	for {
		open := strings.Index(text, "{{")
		if statement := strings.Index(text, "{%"); statement >= 0 && (open < 0 || statement < open) {
			open = statement
		}
		if open < 0 {
			return found
		}
		end := templateEnd(text, open)
		if template := text[open:end]; varsWord.MatchString(template) {
			found = append(found, template)
		}
		text = text[end:]
	}
}

// templateEnd is where the template that opens at open in text ends: after its close, }} or %} as it opened, outside
// its strings; or text's end when it has none.
func templateEnd(text string, open int) int {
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

// rendered is text with each of reference's templates in it filled in from values by the name it captures.
func rendered(text string, reference *regexp.Regexp, values map[string]string) string {
	return reference.ReplaceAllStringFunc(text, func(ref string) string {
		return values[reference.FindStringSubmatch(ref)[1]]
	})
}

// varsFilledIn: every template a task's env table or run lines name [vars] by is one the rules fill in, {{vars.NAME}}
// (varsReference). The rules that read a run line, heavyJobsTakeASlot and appBuildsReadTheirServer, read it with those
// filled in from vars, [vars] as mise renders it (mise.Vars); a template naming vars that is left after that could hide
// a command or a flag, so it is a problem of its own, and the rules fail closed rather than miss what it holds.
func varsFilledIn(vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		for _, text := range append(slices.Clone(task.Env), scripts(task)...) {
			for _, left := range varsTemplates(rendered(text, varsReference, vars)) {
				found = append(found, problem{name, "names [vars] in a template the rule cannot fill in, " + left +
					": write {{vars.NAME}}"})
			}
		}
	}
	return found
}

// envReference is a template a task's env value names [env] by, which mise renders when the task runs.
var envReference = regexp.MustCompile(`\{\{\s*env\.(\w+)\s*\}\}`)

// serverStaysTLS: [env]'s TELEPHONE_SERVER is https, and only a dev:* task overrides it in its env table, and only to
// the local server at loopback, by name or by address. An Android device reaches this Mac's loopback through adb
// reverse, as dev:android sets up; the emulator's alias for it, 10.0.2.2, is on a phone whichever host on its network
// has that address. The core trusts the URL Start is given (RFC 8.3), and its net/http is outside both iOS's App
// Transport Security and Android's cleartext policy. tools/serverurl reads what a task's build carries
// (appBuildsReadTheirServer); this rule and appsTakeTheServer hold the inputs too, so a build no task reads, Xcode's
// or Android Studio's Run or a gradle command through mise run heavy, takes no other server from this repository. A
// run line sets TELEPHONE_SERVER for no task, dev ones included (appBuildsReadTheirServer). env is [env] as mise
// renders it (mise.Env), and renders the dev tasks' references to it. vars is [vars] as mise renders it (mise.Vars),
// and fills in each task's references to it before its env table is read, so a URL in [vars] counts in each task
// that names it (varsFilledIn). A problem with [env] names no task.
func serverStaysTLS(env, vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	if u, err := url.Parse(env[serverVariable]); err != nil || u.Scheme != "https" || u.Host == "" {
		found = append(found, problem{"", fmt.Sprintf("[env]'s %s, %s, is not https", serverVariable,
			env[serverVariable])})
	}
	for name, task := range tasks {
		for _, entry := range task.Env {
			value, ok := strings.CutPrefix(rendered(entry, varsReference, vars), serverVariable+"=")
			switch {
			case !ok:
			case !strings.HasPrefix(name, "dev:"):
				found = append(found, problem{name, "overrides " + serverVariable + ": only a dev:* task may, " +
					"to the local server"})
			case !local(rendered(value, envReference, env)):
				found = append(found, problem{name, "points " + serverVariable + " at " + value + ": a dev task " +
					"points it at this Mac's loopback alone"})
			}
		}
	}
	return found
}

// local is whether raw is a URL of loopback, by name or by address.
func local(raw string) bool {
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

// serverField is the one line of the Android build that names SERVER_URL, in serverScript: BuildConfig's field, which
// the app hands the core, read from serverVariable alone.
const (
	serverScript = "android/app/build.gradle.kts"
	serverField  = `buildConfigField("String", "SERVER_URL", ` +
		`"\"${providers.environmentVariable("` + serverVariable + `").get()}\"")`
)

// appsTakeTheServer: each app's build takes the server from TELEPHONE_SERVER alone, so a literal in it can't put a
// build on plain http past serverStaysTLS, in a build no task reads. In ios/project.yml every TelephoneServer, the
// Info.plist key the app reads, is exactly $(TELEPHONE_SERVER), and nothing sets TELEPHONE_SERVER, which xcodebuild
// would take as a build setting. In the Android build's code (androidBuild) the one line that names SERVER_URL is
// serverField, in serverScript: a field that build-logic's conventions set on a build type or a variant would override
// defaultConfig's. It reads project.yml by the path file gives it, a path from root, and walks android/ under root.
func appsTakeTheServer(root string, file func(path string) string) ([]baselines.Finding, error) {
	src, err := os.ReadFile(file("ios/project.yml"))
	if err != nil {
		return nil, err
	}
	var project yaml.Node
	if err := yaml.Unmarshal(src, &project); err != nil {
		return nil, fmt.Errorf("ios/project.yml: %w", err)
	}
	found := projectServer(&project)
	files, err := androidBuild(root)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		for i, line := range f.lines {
			if !f.properties && strings.Contains(line, "SERVER_URL") &&
				(f.rel != serverScript || strings.TrimSpace(line) != serverField) {
				found = append(found, at(f.rel, i+1, "names SERVER_URL but in the one field that reads "+
					serverVariable+" alone, in "+serverScript+": "+serverField))
			}
		}
	}
	return found, nil
}

// projectServer finds, under node of ios/project.yml, each TelephoneServer other than $(TELEPHONE_SERVER) and each
// TELEPHONE_SERVER key.
func projectServer(node *yaml.Node) []baselines.Finding {
	var found []baselines.Finding
	want := "$(" + serverVariable + ")"
	if node.Kind == yaml.MappingNode {
		for pair := range slices.Chunk(node.Content, 2) {
			key, value := pair[0], pair[1]
			switch {
			case key.Value == "TelephoneServer" && (value.Kind != yaml.ScalarNode || value.Value != want):
				found = append(found, at("ios/project.yml", key.Line, "sets TelephoneServer to "+value.Value+
					": an app takes it from "+want+" alone"))
			case key.Value == serverVariable:
				found = append(found, at("ios/project.yml", key.Line, "sets "+serverVariable+", which mise.toml's "+
					"[env] and a dev task alone set"))
			}
		}
	}
	for _, child := range node.Content {
		found = append(found, projectServer(child)...)
	}
	return found
}

// Every app build talks to our server over https but a dev task's, which talks to the local server (serverStaysTLS),
// and each app takes it from TELEPHONE_SERVER alone (appsTakeTheServer). It reads mise.toml's [env], [vars] and tasks
// through mise, and ios/project.yml through fixture.Outside; it walks android/ at the repository's root, as
// TestDependencyVerificationStaysStrict does, and keys its cached result on serverScript (fixture.Outside).
func TestEveryBuildTalksToTheServerOverTLSButTheDevTasks(t *testing.T) {
	all := tasks(t)
	env, err := mise.Env(t.Context(), fixture.RepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	vars, err := mise.Vars(t.Context(), fixture.RepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range serverStaysTLS(env, vars, all) {
		t.Errorf("mise.toml: task %q %s", p.task, p.msg)
	}
	fixture.Outside(t, serverScript)
	outside := func(path string) string { return fixture.Outside(t, path) }
	found, err := appsTakeTheServer(fixture.RepositoryRoot(t), outside)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range found {
		t.Errorf("%s: %s", f.Pos, f.Message)
	}
}

func TestTasksKeepTheRules(t *testing.T) {
	all := tasks(t)
	vars, err := mise.Vars(t.Context(), fixture.RepositoryRoot(t), nil)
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
// stops a change that loosens the check itself. A gradle command's flags could (gradleVerifiesEveryDependency), and so
// could mise.toml's environment, a gradle.properties, build code or the metadata's configuration (verificationLoosened).
// It reads mise.toml and the metadata through fixture.Outside, and walks android/ at the repository's root.
func TestDependencyVerificationStaysStrict(t *testing.T) {
	outside := func(path string) string { return fixture.Outside(t, path) }
	found, err := verificationLoosened(fixture.RepositoryRoot(t), outside)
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
		file := func(path string) string { return filepath.Join(dir, filepath.FromSlash(path)) }
		found, err := verificationLoosened(dir, file)
		if err != nil {
			return nil, err
		}
		apps, err := appsTakeTheServer(dir, file)
		if err != nil {
			return nil, err
		}
		found = append(found, apps...)
		problems, err := checkRunsEveryCheckTask(t.Context(), dir, mise.Isolated(dir), all)
		if err != nil {
			return nil, err
		}
		env, err := mise.Env(t.Context(), dir, mise.Isolated(dir))
		if err != nil {
			return nil, err
		}
		vars, err := mise.Vars(t.Context(), dir, mise.Isolated(dir))
		if err != nil {
			return nil, err
		}
		problems = append(problems, serverStaysTLS(env, vars, all)...)
		for _, rule := range varsRules {
			problems = append(problems, rule(vars, all)...)
		}
		for _, rule := range taskRules {
			problems = append(problems, rule(all)...)
		}
		for _, p := range problems {
			found = append(found, baselines.Finding{Pos: "mise.toml:" + strconv.Itoa(lines[p.task]), Message: p.msg})
		}
		return found, nil
	}
	fixture.Lint(t, filepath.Join("testdata", "tasks"), driver.HashWant, nil, lint)
}

// headers are the line of each task's [tasks.<name>] header in a mise.toml, where its marks sit, and, under "", the
// [env] header's, where a problem that names no task sits: mise reads the tasks, and says nothing of lines.
func headers(t *testing.T, path string) map[string]int {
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
	got := commands([]string{"A=1 emulator -avd x -no-snapshot && adb wait", "emulator -avd y"})
	want := [][]string{{"emulator", "-avd", "x", "-no-snapshot"}, {"adb", "wait"}, {"emulator", "-avd", "y"}}
	if !slices.EqualFunc(got, want, slices.Equal) {
		t.Fatalf("commands = %q; want %q", got, want)
	}
}
