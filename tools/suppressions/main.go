// Command suppressions fails on a comment that switches a linter's rules off in one place, where the linter has no way
// to refuse one itself: a SwiftLint command, swiftlint:disable or swiftlint:enable with or without :next, :this or
// :previous, in any file under ios/. A rule that is wrong for a case changes through a proposal, for every case at
// once (RFC 10.3); a command would switch it off in one place, and nothing would count it. There is no baseline. Go's
// directives are the nosuppress analyzer's (tools/analyzers/nosuppress).
//
// It reads the files git lists under each ban's folder, tracked or new but not ignored, so a package's build folder
// is not read. A tree without the folder passes.
//
//	suppressions [-dry-run] [-verbose] [-yes]
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"telephone.computer/tools/internal/git"
	"telephone.computer/tools/internal/scope"
)

// Ban is one linter's commands, refused in every file under a folder.
type Ban struct {
	// Root is the folder, slash-separated from the repository's root.
	Root string
	// Marker is in every command of the linter's, as the linter finds them.
	Marker string
	// Linter names the linter in a finding.
	Linter string
}

// Bans are every folder's. SwiftLint reads a comment that holds swiftlint: as a command, whatever space follows the
// colon (swiftlint: disable works as well as swiftlint:disable) and wherever in the comment it stands, so the marker
// is swiftlint: alone. SwiftLint matches it in lower case only.
var Bans = []Ban{{Root: "ios", Marker: "swiftlint:", Linter: "SwiftLint"}}

func main() {
	dryRun := flag.Bool("dry-run", false, "print the bans and the files they would read, and read none")
	verbose := flag.Bool("verbose", false, "print every file read")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	files, err := Files(".")
	if err != nil {
		fmt.Fprintln(os.Stderr, "suppressions:", err)
		os.Exit(2)
	}
	if *dryRun {
		for _, ban := range Bans {
			fmt.Printf("ban %s's commands (%s) under %s/\n", ban.Linter, ban.Marker, ban.Root)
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

// Files lists, in order, the files git knows under the bans' folders in the repository at root, slash-separated from
// it: tracked, or new and not ignored.
func Files(root string) ([]string, error) {
	args := []string{"ls-files", "-z", "--cached", "--others", "--exclude-standard", "--"}
	for _, ban := range Bans {
		args = append(args, ban.Root)
	}
	out, err := git.Raw(root, nil, args...)
	if err != nil {
		return nil, err
	}
	var files []string
	for file := range strings.SplitSeq(strings.TrimRight(string(out), "\x00"), "\x00") {
		if file != "" {
			files = append(files, file)
		}
	}
	slices.Sort(files)
	return files, nil
}

// Finding is a linter's command at a file's line.
type Finding struct {
	// Pos is file:line, the file slash-separated from the root.
	Pos, Message string
}

// Find returns a finding for each line holding the marker of a ban whose folder holds the file, in files
// (slash-separated from root). A file that is gone is skipped: git lists a deleted file until its deletion is
// committed.
func Find(root string, files []string) ([]Finding, error) {
	var found []Finding
	for _, file := range files {
		for _, ban := range Bans {
			if !scope.Within(file, ban.Root) {
				continue
			}
			data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(file)))
			if errors.Is(err, fs.ErrNotExist) {
				break
			}
			if err != nil {
				return nil, err
			}
			for i, line := range strings.Split(string(data), "\n") {
				if strings.Contains(line, ban.Marker) {
					found = append(found, Finding{
						Pos: fmt.Sprintf("%s:%d", file, i+1),
						Message: fmt.Sprintf("a %s command (%s) switches its rules off in one place: fix the code, "+
							"or propose a change to the rule", ban.Linter, ban.Marker),
					})
				}
			}
		}
	}
	return found, nil
}
