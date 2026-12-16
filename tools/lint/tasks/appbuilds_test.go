package tasks_test

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/agp"
	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/fixture"
	"telephone.computer/tools/internal/mise"
)

// serverReader is the tool that reads the server an app build's product carries (tools/cmd/product), as a command's word
// names it; devFlag its flag that allows this Mac's loopback, a dev build's alone; and journeyFlag its flag that allows
// the replay build's core, a journey's build's alone (proposal 0045).
const (
	serverReader = "/tools/cmd/product"
	devFlag      = "dev"
	journeyFlag  = "journey"
)

// journeyTasks are the tasks that build the apps for their journeys, over the replay build's core: the only tasks that
// may pass journeyFlag.
var journeyTasks = []string{"dev:ios-journey", "dev:android-journey"}

// noCoreChecks are the [vars] that refuse a device whose app holds a core.sqlite, one per platform. A journey build's
// core is the replay build's, whose player answers a login it did not link with the 401 of a removed device, and
// whatsmeow then deletes that device's keys: a task that installs one runs a check first (checkJourneyInstallsAreChecked).
var noCoreChecks = []string{"ios_no_core", "android_no_core"}

// readerFlags are the flags of tools/cmd/product a read may pass, each by its name: devFlag, journeyFlag, and those that
// leave its verdict and exit alone. Any other, -dry-run or -h (each exits 0 on a refused product) or a flag a later change adds,
// makes the read one the lint refuses, so a renamed flag fails closed.
var readerFlags = []string{devFlag, journeyFlag, "verbose", "yes"}

// appModule is the Android app's module, and appNamespace its namespace's package as a path (android/app/build.gradle.kts),
// under which AGP generates each variant's BuildConfig.java (tools/internal/agp).
const (
	appModule    = "android/app"
	appNamespace = "computer/telephone/app"
)

// serverVariable is the variable a task gives an app build its server by: [env]'s, or a dev task's env table's.
const serverVariable = "TELEPHONE_SERVER"

// appTasks are the Gradle tasks that build the Android app, each capturing the variant it builds: in the app's project,
// with or without the leading colon, or, unqualified, in every project, the app's included. apk says it writes the
// variant's APK (agp.FormatAPK). One that captures no variant builds every variant.
var appTasks = []struct {
	task *regexp.Regexp
	apk  bool
}{
	{regexp.MustCompile(`^(?::?app:)?assemble([A-Z]\w*)?$`), true},
	{regexp.MustCompile(`^(?::?app:)?bundle([A-Z]\w*)?$`), false},
	{regexp.MustCompile(`^(?::?app:)?build()$`), false},
}

// gradleInstall is a Gradle task that installs the app on a device: a second Gradle run after the read builds the app
// again, from whatever its build scripts, properties and environment say by then, and installs that unread build.
var gradleInstall = regexp.MustCompile(`^(?::?app:)?(?:install|launch)([A-Z]\w*)?$`)

// connectedRun is a Gradle task that runs the app's tests on a device, the app's own or a module's that targets the
// app, the benchmark's or the journeys': in either project, or, unqualified, in every project. It builds and installs
// the app in the same run, so no read can come between them; tools/cmd/jank builds, reads, then installs with adb, and
// dev:android-journey does the same before tools/cmd/journey runs the journeys.
var connectedRun = regexp.MustCompile(`^(?::?(?:app|benchmark|journeys):)?(?:connected\w*|deviceCheck)$`)

// adbInstalls are the words of adb, adb shell pm's included, that install the APKs that follow them.
var adbInstalls = []string{"install", "install-multiple", "install-multi-package"}

// configWriter is the Gradle task that writes a variant's BuildConfig.java alone, building nothing else.
var configWriter = regexp.MustCompile(`^(?::?app:)?generate([A-Z]\w*)BuildConfig$`)

// appStep is what a command does to a product of an app build: writes it, builds the app from it, installs the app
// where it runs, or reads the server it carries; or deletes the file or folder product names, and what lies under it.
// apk is, on a write, the APK it writes too, and on an install, the APK it installs.
type appStep struct {
	product, apk                             string
	writes, builds, installs, reads, deletes bool
}

// parseAppSteps returns what words, a command's, do to the apps' products, and the problem with how they name them, if
// any. A word counts without the quotes around it.
func parseAppSteps(words []string) ([]appStep, string) {
	words = stripQuotes(words)
	if len(words) > 0 && words[0] == "rm" {
		return deleteSteps(words[1:]), ""
	}
	if adb := slices.IndexFunc(words, func(word string) bool { return filepath.Base(word) == "adb" }); adb >= 0 {
		return parseADBSteps(words[adb+1:])
	}
	program := slices.IndexFunc(words, func(word string) bool {
		return slices.Contains([]string{"xcodebuild", "gradle", "gradlew"}, filepath.Base(word)) ||
			strings.HasSuffix(word, serverReader)
	})
	if program < 0 {
		return nil, ""
	}
	args := words[program+1:]
	switch filepath.Base(words[program]) {
	case "xcodebuild":
		return parseXcodebuildSteps(args)
	case "gradle", "gradlew":
		return parseGradleSteps(args)
	}
	var steps []appStep
	var msgs []string
	for _, arg := range args {
		switch {
		case !literalPattern.MatchString(arg):
			msgs = append(msgs, "passes "+arg+" to tools/cmd/product, which is not a literal flag or path: write each "+
				"as it is")
		case !strings.HasPrefix(arg, "-"):
			steps = append(steps, appStep{product: arg, reads: true})
		case !slices.Contains(readerFlags, parseFlagName(arg)):
			msgs = append(msgs, "passes "+arg+" to tools/cmd/product, which may then pass a product it refuses: pass "+
				"it -dev, -journey, -verbose or -yes alone")
		}
	}
	if len(msgs) == 0 {
		return steps, ""
	}
	return steps, msgs[0]
}

// deleteSteps are what rm does with args: deletes each literal path, file or folder, it names. A path the shell
// expands, a glob's or a variable's, deletes nothing the lint can name.
func deleteSteps(args []string) []appStep {
	var steps []appStep
	for _, arg := range args {
		if !strings.HasPrefix(arg, "-") && literalPattern.MatchString(arg) {
			steps = append(steps, appStep{product: filepath.Clean(arg), deletes: true})
		}
	}
	return steps
}

// parseADBSteps returns what adb does with args to the Android app: installs each variant's APK (agp) it names after
// an install word (adbInstalls), as a build of that variant. Any other file it installs is a problem: no read names its
// product.
func parseADBSteps(args []string) ([]appStep, string) {
	at := slices.IndexFunc(args, func(arg string) bool { return slices.Contains(adbInstalls, arg) })
	if at < 0 {
		return nil, ""
	}
	var steps []appStep
	for _, arg := range args[at+1:] {
		if strings.HasPrefix(arg, "-") {
			continue
		}
		module, variant, ok := agp.ParseAPK(arg)
		if !ok || module != appModule {
			return nil, "installs " + arg + " with adb, which is no variant's APK of the app: install " +
				agp.FormatAPK(appModule, "<variant>") + ", which tools/cmd/product reads the BuildConfig of"
		}
		steps = append(steps, appStep{product: buildConfig(variant), apk: arg, builds: true, installs: true})
	}
	return steps, ""
}

// literalPattern matches a word of a tools/cmd/product read that the shell passes on as it is, a flag or a path: no
// expansion, glob or quote inside it can turn it into another flag, -dev for one.
var literalPattern = regexp.MustCompile(`^[\w./=-]+$`)

// stripQuotes returns words with the quotes around each trimmed, as the shell passes them on.
func stripQuotes(words []string) []string {
	words = slices.Clone(words)
	for i, word := range words {
		words[i] = strings.Trim(word, `"'`)
	}
	return words
}

// parseFlagName returns the name of the flag arg sets, as Go's flag package reads it: without its dashes and any
// =value.
func parseFlagName(arg string) string {
	name, _, _ := strings.Cut(strings.TrimLeft(arg, "-"), "=")
	return name
}

// parseXcodebuildSteps returns what xcodebuild does with args to the iOS app: its scheme, Telephone, builds the app's
// Info.plist under the derived data folder, by configuration (Debug unless named) and platform; test installs it on
// the Simulator, where it runs. The app's project or target named otherwise builds it where no path is known.
func parseXcodebuildSteps(args []string) ([]appStep, string) {
	flag := func(name, otherwise string) string {
		if at := slices.Index(args, name); at >= 0 && at+1 < len(args) {
			return args[at+1]
		}
		return otherwise
	}
	if flag("-scheme", "") != "Telephone" {
		if flag("-target", "") == "Telephone" || filepath.Base(flag("-project", "")) == "Telephone.xcodeproj" {
			return nil, "builds the app other than by -scheme Telephone, so no path names its product for " +
				"tools/cmd/product"
		}
		return nil, ""
	}
	derived := flag("-derivedDataPath", "")
	if derived == "" {
		return nil, "builds the app without -derivedDataPath, so no path names its product for tools/cmd/product"
	}
	platform := "iphoneos"
	if strings.Contains(strings.Join(args, " "), "iOS Simulator") {
		platform = "iphonesimulator"
	}
	product := fmt.Sprintf("%s/Build/Products/%s-%s/Telephone.app/Info.plist", derived, flag("-configuration", "Debug"),
		platform)
	return []appStep{{product: product, writes: true, builds: true, installs: slices.Contains(args, "test")}}, ""
}

// parseGradleSteps returns what gradle's task names in args do to the Android app's variants' BuildConfig.java
// (appTasks, configWriter).
func parseGradleSteps(args []string) ([]appStep, string) {
	var steps []appStep
	for _, arg := range args {
		if gradleInstall.MatchString(arg) {
			return nil, "installs the app with Gradle's " + arg + ", which builds it again from whatever its inputs " +
				"say by then: assemble it, read it, then adb install its APK"
		}
		if connectedRun.MatchString(arg) {
			return nil, "runs the app's tests on a device with Gradle's " + arg + ", which builds and installs the " +
				"app again after any read: run tools/cmd/jank, or dev:android-journey then tools/cmd/journey, which install " +
				"the build their read saw, with adb"
		}
		if m := configWriter.FindStringSubmatch(arg); m != nil {
			steps = append(steps, appStep{product: buildConfig(m[1]), writes: true})
		}
		for _, app := range appTasks {
			m := app.task.FindStringSubmatch(arg)
			switch {
			case m == nil:
			case m[1] == "":
				return nil, "builds every variant of the app with " + arg + ": name the variant, so tools/cmd/product " +
					"reads its product"
			default:
				step := appStep{product: buildConfig(m[1]), writes: true, builds: true}
				if app.apk {
					step.apk = formatAPK(m[1])
				}
				steps = append(steps, step)
			}
		}
	}
	return steps, ""
}

// buildConfig is the generated BuildConfig.java of the variant a Gradle task spells as variant, as Debug for debug.
func buildConfig(variant string) string {
	return agp.FormatBuildConfig(appModule, appNamespace, strings.ToLower(variant[:1])+variant[1:])
}

// formatAPK returns the APK of the variant a Gradle task spells as variant (agp.FormatAPK).
func formatAPK(variant string) string {
	return agp.FormatAPK(appModule, strings.ToLower(variant[:1])+variant[1:])
}

// joinerPattern is what joins two commands in a run line: && runs the next only if the last succeeded, and ||, ;, | and
// & run it whatever the last did, or what a pipe's last command did. A line of several lines is checkOneLiners'
// problem.
var joinerPattern = regexp.MustCompile(`&&|\|\||[;|&]`)

// reader is the words a read starts with, its program: tools/cmd/product, by go run from the repository's root.
var reader = []string{"go", "run", "." + serverReader}

// splitShellCommands returns the commands of a run line as sh splits it, each as written, its quotes kept: at each
// joiner (&&, ||, ;, | or &) outside quotes and escapes; and the comment it ends in, from a # that starts a word, or
// "".
func splitShellCommands(line string) (commands []string, comment string) {
	start, quote := 0, byte(0)
	for i := 0; i < len(line); i++ {
		switch c := line[i]; {
		case quote != 0:
			if c == quote {
				quote = 0
			} else if c == '\\' && quote == '"' {
				i++
			}
		case c == '\\':
			i++
		case c == '\'' || c == '"' || c == '`':
			quote = c
		case c == '#' && (i == 0 || strings.ContainsRune(" \t;&|(", rune(line[i-1]))):
			return append(commands, line[start:i]), line[i:]
		case c == ';' || c == '|' || c == '&':
			commands = append(commands, line[start:i])
			if i+1 < len(line) && line[i+1] == c && c != ';' {
				i++
			}
			start = i + 1
		}
	}
	return append(commands, line[start:]), ""
}

// splitAsWritten returns the problems with how a run line names tools/cmd/product: only a command of its own, whose first
// words are reader, reads, so a mention anywhere else, an echo's, a !'s, a string's, a comment's, one after a
// variable set for it or one of a look-alike path, is one the lint might count as a read that stops nothing.
func splitAsWritten(line string) []string {
	var msgs []string
	cmds, comment := splitShellCommands(line)
	if strings.Contains(comment, serverReader) {
		msgs = append(msgs, "names tools/cmd/product in a comment, which runs nothing: "+comment)
	}
	for _, cmd := range cmds {
		words := strings.Fields(cmd)
		if strings.Contains(cmd, serverReader) && (len(words) < len(reader) || !slices.Equal(words[:len(reader)], reader)) {
			msgs = append(msgs, "names tools/cmd/product in a command other than its read, "+strings.Join(reader, " ")+
				" first: "+strings.TrimSpace(cmd))
		}
	}
	return msgs
}

// collectAppCommands returns the words of each command lines run, split as sh splits them (splitShellCommands), without
// a comment and without the variables set before a command's program, so a step in a string or a comment counts for
// nothing.
func collectAppCommands(lines []string) [][]string {
	var all [][]string
	for _, line := range lines {
		cmds, _ := splitShellCommands(line)
		for _, cmd := range cmds {
			words := strings.Fields(cmd)
			for len(words) > 0 && strings.Contains(words[0], "=") {
				words = words[1:]
			}
			if len(words) > 0 {
				all = append(all, words)
			}
		}
	}
	return all
}

// reads is whether words, a command's, read a product's server with tools/cmd/product.
func reads(words []string) bool {
	steps, _ := parseAppSteps(words)
	return slices.ContainsFunc(steps, func(step appStep) bool { return step.reads })
}

// hasAppSteps reports whether words, a command's, do anything to an app build's product: delete, write, install or read
// it.
func hasAppSteps(words []string) bool {
	steps, _ := parseAppSteps(words)
	return len(steps) > 0
}

// passesReaderFlag is whether words, a command's, run tools/cmd/product with the flag named name, each word read as
// parseAppSteps reads it.
func passesReaderFlag(words []string, name string) bool {
	words = stripQuotes(words)
	at := slices.IndexFunc(words, func(word string) bool { return strings.HasSuffix(word, serverReader) })
	return at >= 0 && slices.ContainsFunc(words[at+1:], func(word string) bool {
		return strings.HasPrefix(word, "-") && parseFlagName(word) == name
	})
}

// checkAppBuildsReadTheirServer: every task that builds an app reads the server its product carries with
// tools/cmd/product, which refuses all but [env]'s https server and, for a dev build, loopback: whatever input put a URL
// in the build, the product holds it. These are what that check cannot see itself. It reads the product the build
// wrote, the built Info.plist under xcodebuild's -derivedDataPath or the BuildConfig.java of each variant Gradle
// builds, after the last command that wrote it, which a delete of it precedes; and when the task installs the build on
// a device or the Simulator, before the command that installs it, so a refused build never runs. An Android install is
// adb's, of the APK the build the read follows wrote: Gradle's install and launch tasks build the app again, unread
// (gradleInstall), and so do its connected test runs, the benchmark module's included (connectedRun), which
// tools/cmd/jank replaces. A run line that deletes, builds, reads or installs a product joins its commands with &&
// alone (joinerPattern), so a failure stops the rest of it; it names tools/cmd/product only in a read, a command of its
// own that starts go run ./tools/cmd/product (splitAsWritten); and a step counts only where sh runs it, outside a string
// or a comment (collectAppCommands). No run line gives one command its own TELEPHONE_SERVER, which the read would not
// see; a run line may pass $TELEPHONE_SERVER on, as xcodebuild needs. Only a dev:* task passes -dev, which allows
// loopback, and a read passes no flag but readerFlags. vars is [vars] as mise renders it (mise.ReadVars): a task's
// {{vars.NAME}} counts as what it names (checkVarsFilledIn).
func checkAppBuildsReadTheirServer(vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		var lines []string
		for _, script := range listScripts(task) {
			line := renderTemplate(script, varsReference, vars)
			lines = append(lines, line)
			for _, word := range strings.Fields(line) {
				word = strings.Trim(word, `"'`)
				value, ok := strings.CutPrefix(word, serverVariable+"=")
				if value = strings.Trim(value, `"'`); ok && value != "$"+serverVariable && value != "${"+serverVariable+"}" {
					found = append(found, problem{name, "sets " + serverVariable + " on a run line, " + word + ", which " +
						"one command sees alone: set it in the task's env table, which tools/cmd/product's read shares"})
				}
			}
		}
		for _, line := range lines {
			for _, msg := range splitAsWritten(line) {
				found = append(found, problem{name, msg})
			}
			joins := joinerPattern.FindAllString(line, -1)
			at := slices.IndexFunc(joins, func(j string) bool { return j != "&&" })
			switch {
			case at < 0:
			case slices.ContainsFunc(collectAppCommands([]string{line}), reads):
				found = append(found, problem{name, "joins tools/cmd/product's read into its run line by " + joins[at] +
					", which runs on past a refusal: join that line's commands with && alone"})
			case slices.ContainsFunc(collectAppCommands([]string{line}), hasAppSteps):
				found = append(found, problem{name, "joins a step of an app build, a delete, a build, a read or an " +
					"install, into its run line by " + joins[at] + ", which runs on past a failure: join that line's " +
					"commands with && alone"})
			}
		}
		var steps [][]appStep
		for _, words := range collectAppCommands(lines) {
			step, msg := parseAppSteps(words)
			if msg != "" {
				found = append(found, problem{name, msg})
			}
			if passesReaderFlag(words, journeyFlag) && !slices.Contains(journeyTasks, name) {
				found = append(found, problem{name, "passes -" + journeyFlag + " to tools/cmd/product: only a journey " +
					"task, " + strings.Join(journeyTasks, " or ") + ", builds over the replay build's core"})
			}
			if passesReaderFlag(words, devFlag) && !strings.HasPrefix(name, "dev:") {
				found = append(found, problem{name, "passes -" + devFlag + " to tools/cmd/product: only a dev:* task " +
					"builds against this Mac's loopback"})
			}
			steps = append(steps, step)
		}
		found = append(found, findUnreadProducts(name, steps)...)
	}
	return found
}

// checkJourneyInstallsAreChecked: a task that installs a journey build, one that passes -journey to tools/cmd/product
// or depends on a task that does (journeyTasks), runs a no-core check (noCoreChecks) in a run line before its first
// line that installs an app on a device or the Simulator, so a replay build never lands on a core it did not make. vars
// is [vars] as mise renders it: a check counts by the text it renders to.
func checkJourneyInstallsAreChecked(vars map[string]string, tasks map[string]mise.Task) []problem {
	var found []problem
	for name, task := range tasks {
		var lines []string
		for _, script := range listScripts(task) {
			lines = append(lines, renderTemplate(script, varsReference, vars))
		}
		journey := slices.ContainsFunc(task.Depends, func(dep string) bool { return slices.Contains(journeyTasks, dep) }) ||
			slices.ContainsFunc(collectAppCommands(lines), func(words []string) bool {
				return passesReaderFlag(words, journeyFlag)
			})
		if !journey {
			continue
		}
		checked := false
		for _, line := range lines {
			if slices.ContainsFunc(collectAppCommands([]string{line}), installsApp) {
				if !checked {
					found = append(found, problem{name, "installs a journey build with no no-core check before it: run " +
						"{{vars.ios_no_core}} or {{vars.android_no_core}} in a run line before the install, so a replay " +
						"build never lands on a core it did not make"})
				}
				break
			}
			checked = checked || slices.ContainsFunc(noCoreChecks, func(check string) bool {
				return vars[check] != "" && strings.Contains(line, vars[check])
			})
		}
	}
	return found
}

// installsApp reports whether words, a command's, install an app on a device or the Simulator: adb's install, adb
// shell pm's included (adbInstalls), or simctl's.
func installsApp(words []string) bool {
	words = stripQuotes(words)
	for i, word := range words {
		switch filepath.Base(word) {
		case "adb":
			return slices.ContainsFunc(words[i+1:], func(arg string) bool { return slices.Contains(adbInstalls, arg) })
		case "simctl":
			return i+1 < len(words) && words[i+1] == "install"
		}
	}
	return false
}

// findUnreadProducts returns the problems with a task's steps, a list per command in order. Each product a command
// builds is read after the last command that writes it without installing it; and, when a command installs it, between
// the last such write before the first install and that install. The write that read follows is the first since the
// product was last deleted, so a build that writes it elsewhere leaves none for the read, which then refuses.
func findUnreadProducts(task string, steps [][]appStep) []problem {
	var built []string
	for _, command := range steps {
		for _, step := range command {
			if step.builds && !slices.Contains(built, step.product) {
				built = append(built, step.product)
			}
		}
	}
	var found []problem
	for _, product := range built {
		var writes, reads []int
		installed, installs := -1, ""
		for i, command := range steps {
			for _, step := range command {
				switch {
				case step.product != product:
				case step.installs:
					if installed < 0 {
						installed, installs = i, step.apk
					}
				case step.writes:
					writes = append(writes, i)
				case step.reads:
					reads = append(reads, i)
				}
			}
		}
		readBetween := func(after, before int) bool {
			return slices.ContainsFunc(reads, func(r int) bool { return after < r && r < before })
		}
		last, beforeInstall := -1, -1 // the last write, and the last before the first install, or of all
		for _, w := range writes {
			last = w
			if installed < 0 || w < installed {
				beforeInstall = w
			}
		}
		never := "builds the app (" + product + ") but never reads its server with tools/cmd/product after building it last"
		switch {
		case len(reads) == 0 || installed < 0 && !readBetween(last, len(steps)):
			found = append(found, problem{task, never})
		case installed >= 0 && (beforeInstall < 0 || !readBetween(beforeInstall, installed)):
			found = append(found, problem{task, "installs the app (" + product + ") before tools/cmd/product reads its " +
				"server: build it, read it, then install it"})
		case last > installed && !readBetween(last, len(steps)):
			found = append(found, problem{task, never})
		case !isDeletedBefore(writes, findDeletes(steps, product), beforeInstall):
			found = append(found, problem{task, describeStale(product)})
		case installs != "" && !slices.ContainsFunc(steps[beforeInstall], func(step appStep) bool {
			return step.writes && step.apk == installs
		}):
			found = append(found, problem{task, "installs " + installs + ", which the build the read follows does " +
				"not write: assemble the variant, read it, then install it"})
		case installs != "" && !isDeletedBefore(writes, findDeletes(steps, installs), beforeInstall):
			found = append(found, problem{task, describeStale(installs)})
		}
	}
	return found
}

// isDeletedBefore reports whether a command deletes the product between relied, the write a read relies on, and the
// write before it, both among writes, the commands that write it, so the read finds what relied wrote or nothing
// (deletes).
func isDeletedBefore(writes, deletes []int, relied int) bool {
	at := slices.Index(writes, relied)
	if at < 0 {
		return true // no write to rely on, which is another problem
	}
	previous := -1
	if at > 0 {
		previous = writes[at-1]
	}
	return slices.ContainsFunc(deletes, func(d int) bool { return previous < d && d < relied })
}

// findDeletes returns the commands among steps that delete path, or a folder it lies in.
func findDeletes(steps [][]appStep, path string) []int {
	var at []int
	for i, command := range steps {
		if slices.ContainsFunc(command, func(step appStep) bool {
			return step.deletes && (step.product == path || strings.HasPrefix(path, step.product+"/"))
		}) {
			at = append(at, i)
		}
	}
	return at
}

// describeStale returns the problem with a build of product, a file it writes, that no command deletes first.
func describeStale(product string) string {
	return "builds the app (" + product + ") over the one an earlier build left: delete it first, rm -f " + product +
		", so tools/cmd/product never reads an old one"
}

// appIDs are the [vars] that copy a package id from the Android build, which an install opens or runs by: each var's
// script, and the settings of it whose literals, joined, make the id. The debug app's is its applicationId and suffix
// (no build type of the debug build adds one). The harness's, a test module's, is its namespace, so long as its
// script names no applicationId, which would replace it.
var appIDs = []struct {
	name, script string
	settings     []string
}{
	{"android_debug_id", "android/app/build.gradle.kts", []string{"applicationId", "applicationIdSuffix"}},
	{"android_jank_id", "android/benchmark/build.gradle.kts", []string{"namespace"}},
	{"android_journeys_id", "android/journeys/build.gradle.kts", []string{"namespace"}},
}

// idSetting is a script's line that sets one of a module's ids to a literal.
var idSetting = regexp.MustCompile(`^\s*(applicationId|applicationIdSuffix|namespace)\s*=\s*"([^"]*)"\s*(?://.*)?$`)

// checkAppIDsHeld: each id [vars] copies from the Android build (appIDs) is what the build sets, so a renamed app fails
// the check, not an install that opens or runs nothing. A finding sits at the script's first line of the id, or its
// first line when it sets none. vars is [vars] as mise renders it, and file gives a script's path from the repository's
// root.
func checkAppIDsHeld(vars map[string]string, file func(path string) string) ([]findings.Finding, error) {
	var found []findings.Finding
	for _, id := range appIDs {
		src, err := os.ReadFile(file(id.script))
		if err != nil {
			return nil, err
		}
		set, line := map[string]string{}, 1
		for i, text := range strings.Split(string(src), "\n") {
			m := idSetting.FindStringSubmatch(text)
			switch {
			case m != nil && slices.Contains(id.settings, m[1]):
				if len(set) == 0 {
					line = i + 1
				}
				set[m[1]] += m[2]
			case !slices.Contains(id.settings, "applicationId") && strings.Contains(text, "applicationId"):
				found = append(found, makeFindingAt(id.script, i+1, "names applicationId, which replaces the namespace "+id.name+
					" copies: the harness's id is its namespace alone"))
			}
		}
		want := ""
		for _, setting := range id.settings {
			want += set[setting]
		}
		if want == "" || vars[id.name] != want {
			found = append(found, makeFindingAt(id.script, line, fmt.Sprintf("sets the id %q by %s, but mise.toml's [vars] "+
				"copies it as %s = %q: make them one", want, strings.Join(id.settings, " and "), id.name, vars[id.name])))
		}
	}
	return found, nil
}

// Every app build talks to our server over https but a dev task's, which talks to the local server
// (checkServerStaysTLS), and each app takes it from TELEPHONE_SERVER alone (checkAppsTakeTheirInputs); the ids an install
// opens or runs by are the build's (checkAppIDsHeld). It reads mise.toml's [env], [vars] and tasks through mise, and
// ios/project.yml and the ids' scripts through fixture.FindOutside; it walks android/ at the repository's root, as
// TestDependencyVerificationStaysStrict does, and keys its cached result on serverScript (fixture.FindOutside).
func TestEveryBuildTalksToTheServerOverTLSButTheDevTasks(t *testing.T) {
	all := loadTasks(t)
	env, err := mise.ReadEnv(t.Context(), fixture.FindRepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	vars, err := mise.ReadVars(t.Context(), fixture.FindRepositoryRoot(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range checkServerStaysTLS(env, vars, all) {
		t.Errorf("mise.toml: task %q %s", p.task, p.msg)
	}
	fixture.FindOutside(t, serverScript)
	outside := func(path string) string { return fixture.FindOutside(t, path) }
	found, err := checkAppsTakeTheirInputs(fixture.FindRepositoryRoot(t), outside)
	if err != nil {
		t.Fatal(err)
	}
	ids, err := checkAppIDsHeld(vars, outside)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range append(found, ids...) {
		t.Errorf("%s: %s", f.Pos, f.Message)
	}
}
