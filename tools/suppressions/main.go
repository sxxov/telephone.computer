// Command suppressions fails on a comment, annotation or attribute that switches a linter's rules off in one place,
// where the linter has no way to refuse one itself:
//   - in any file under ios/: a SwiftLint command, swiftlint:disable or swiftlint:enable with or without :next, :this
//     or :previous; and swift format's swift-format-ignore, for a declaration or, with -file, a file;
//   - in any file under android/: Kotlin's @Suppress and @SuppressWarnings, which detekt and ktlint obey too, with or
//     without a use-site target such as @file:; and Android Lint's @SuppressLint, tools:ignore, tools:keep and
//     noinspection.
//
// A rule that is wrong for a case changes through a proposal, for every case at once (RFC 10.3); a command would
// switch it off in one place, and nothing would count it. There is no baseline. Go's directives are the nosuppress
// analyzer's (tools/analyzers/nosuppress).
//
// It reads the files git lists under each ban's folder, tracked or new but not ignored, so a package's build folder
// is not read. A tree without the folder passes.
//
//	suppressions [-dry-run] [-verbose] [-yes]
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/scope"
)

// Ban is one linter's commands, refused in every file under a folder.
type Ban struct {
	// Root is the folder, slash-separated from the repository's root.
	Root string
	// Marker is in every command of the linter's, as the linter finds them.
	Marker string
	// Command names the command, and the linters that obey it, in a finding.
	Command string
}

// Bans are every folder's, each marker matched as written, in its case.
//   - SwiftLint reads a comment that holds swiftlint: as a command, whatever space follows the colon (swiftlint:
//     disable works as well as swiftlint:disable) and wherever in the comment it stands, so the marker is swiftlint:
//     alone. swift format reads a // or /* comment that starts with swift-format-ignore, a rule's name or -file after it
//     or not.
//   - A Kotlin annotation's marker is its name and opening parenthesis, so @Suppress(, @file:Suppress( and
//     @kotlin.Suppress( are found, its import is not, and Suppress( is not in SuppressLint( or SuppressWarnings(.
//   - Android Lint reads tools:ignore in its XML and a noinspection comment in code, and counts each resource a
//     tools:keep list names as used, so UnusedResources never sees it.
var Bans = []Ban{
	{Root: "ios", Marker: "swiftlint:", Command: "a SwiftLint command (swiftlint:)"},
	{Root: "ios", Marker: "swift-format-ignore", Command: "a swift format command (swift-format-ignore)"},
	{Root: "android", Marker: "Suppress(", Command: "a @Suppress annotation (Kotlin, detekt and ktlint obey it)"},
	{Root: "android", Marker: "SuppressWarnings(", Command: "a @SuppressWarnings annotation (detekt and ktlint obey it)"},
	{Root: "android", Marker: "SuppressLint(", Command: "a @SuppressLint annotation (Android Lint)"},
	{Root: "android", Marker: "tools:ignore", Command: "a tools:ignore attribute (Android Lint)"},
	{Root: "android", Marker: "tools:keep", Command: "a tools:keep attribute (Android Lint)"},
	{Root: "android", Marker: "noinspection", Command: "a noinspection comment (Android Lint)"},
}

func main() {
	dryRun := flag.Bool("dry-run", false, "print the bans and the files they would read, and read none")
	verbose := flag.Bool("verbose", false, "print every file read")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	files, err := git.Files(".", roots()...)
	if err != nil {
		fmt.Fprintln(os.Stderr, "suppressions:", err)
		os.Exit(2)
	}
	if *dryRun {
		for _, ban := range Bans {
			fmt.Printf("ban %s under %s/\n", ban.Command, ban.Root)
		}
		for _, file := range files {
			fmt.Println(file)
		}
		return
	}
	os.Exit(run(".", files, *verbose, os.Stdout, os.Stderr))
}

func run(root string, files []string, verbose bool, stdout, stderr io.Writer) int {
	found, err := Find(root, files)
	if err != nil {
		_, _ = fmt.Fprintln(stderr, "suppressions:", err)
		return 2
	}
	if verbose {
		for _, file := range files {
			_, _ = fmt.Fprintln(stdout, file)
		}
	}
	for _, finding := range found {
		_, _ = fmt.Fprintf(stderr, "%s: %s\n", finding.Pos, finding.Message)
	}
	if len(found) > 0 {
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "suppressions: %d files, no linter switched off\n", len(files))
	return 0
}

// roots are the bans' folders, each once.
func roots() []string {
	var all []string
	for _, ban := range Bans {
		all = append(all, ban.Root)
	}
	slices.Sort(all)
	return slices.Compact(all)
}

// Find returns a finding, at file:line, for each marker on a line of a file that a ban's folder holds, in files
// (slash-separated from root).
func Find(root string, files []string) ([]baselines.Finding, error) {
	var found []baselines.Finding
	for _, file := range files {
		bans := slices.DeleteFunc(slices.Clone(Bans), func(ban Ban) bool { return !scope.Within(file, ban.Root) })
		if len(bans) == 0 {
			continue
		}
		data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(file)))
		if err != nil {
			return nil, err
		}
		for i, line := range strings.Split(string(data), "\n") {
			for _, ban := range bans {
				if strings.Contains(line, ban.Marker) {
					found = append(found, baselines.Finding{
						Pos: fmt.Sprintf("%s:%d", file, i+1),
						Message: fmt.Sprintf("%s switches rules off in one place: fix the code, "+
							"or propose a change to the rule", ban.Command),
					})
				}
			}
		}
	}
	return found, nil
}
