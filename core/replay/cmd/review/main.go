// Command review prints the diff summary of each scrubbed recording waiting for a stamp, the step a person takes before
// a recording is committed (RFC §9.2), and with -approve stamps each one's exact bytes as reviewed. Output made from a
// recording is shown as replay.ReviewOutput reads it, a replay's golden whole and an upgrade fixture's database every
// row, and stamped the same way. A folder stands for every file under it that the Approver's stamp does not cover, as
// the sweep holds every file under a network's testdata, but stamps and recorder reports: what is read is everything
// stamped.
//
//	go run ./core/replay/cmd/review [-against committed.jsonl] recording.jsonl
//	go run ./core/replay/cmd/review core/networks/whatsapp/testdata
//	go run ./core/replay/cmd/review -approve -reviewer NAME core/networks/whatsapp/testdata/app-sends
//	go run ./core/replay/cmd/review -approve -reviewer NAME core/replay/testdata/whatsapp
//	go run ./core/replay/cmd/review -approve -reviewer NAME core/networks/whatsapp/testdata/upgrade/<pins>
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

	"telephone.computer/core/replay"
	"telephone.computer/core/replay/layout"
)

func main() {
	against := flag.String("against", "", "the committed recording this one replaces, with one recording")
	approve := flag.Bool("approve", false, "stamp each recording as reviewed, after reading its summary")
	reviewer := flag.String("reviewer", "", "who reviewed the summaries (required with -approve)")
	flag.Parse()
	if flag.NArg() == 0 {
		fmt.Fprintln(os.Stderr, "usage: review [-against committed.jsonl] [-approve -reviewer NAME] recording.jsonl|folder...")
		os.Exit(2)
	}
	if err := run(os.Stdout, flag.Args(), *against, *approve, *reviewer); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// run reviews the recordings args name (listWaiting), each summary under its path, and stamps each with -approve.
func run(out io.Writer, args []string, against string, approve bool, reviewer string) error {
	paths, err := listWaiting(args)
	if err != nil {
		return err
	}
	if against != "" && len(paths) != 1 {
		return fmt.Errorf("review: -against compares one recording, and %d wait", len(paths))
	}
	for _, path := range paths {
		summary, stamp := review, replay.ApproveReview
		if filepath.Ext(path) != layout.Extension {
			summary, stamp = readOutput, replay.ApproveReviewOutput
		}
		text, err := summary(path, against)
		if err == nil {
			_, err = io.WriteString(out, text)
		}
		if err == nil && approve {
			err = stamp(path, reviewer)
			if err == nil {
				_, err = fmt.Fprintf(out, "stamped %s.review for %s\n", path, reviewer)
			}
		}
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
	}
	return nil
}

// listWaiting returns the files args name: each file as given, and every file under each folder that the Approver's
// stamp does not cover, but a stamp and a recorder's report. A folder where none waits names none; no file at all is an
// error.
func listWaiting(args []string) ([]string, error) {
	var paths []string
	for _, arg := range args {
		info, err := os.Stat(arg)
		if err != nil {
			return nil, err
		}
		if !info.IsDir() {
			paths = append(paths, arg)
			continue
		}
		err = filepath.WalkDir(arg, func(path string, entry fs.DirEntry, err error) error {
			if err == nil && !entry.IsDir() && filepath.Ext(path) != layout.StampSuffix && !layout.IsReport(path) &&
				replay.CheckReview(path) != nil {
				paths = append(paths, path)
			}
			return err
		})
		if err != nil {
			return nil, err
		}
	}
	if len(paths) == 0 {
		return nil, errors.New("review: no file waits for a stamp")
	}
	slices.Sort(paths)
	return slices.Compact(paths), nil
}

// readOutput returns the output at path, under its path, as replay.ReviewOutput shows it.
func readOutput(path, _ string) (string, error) {
	shown, err := replay.ReviewOutput(path)
	return fmt.Sprintf("== %s\n%s", path, shown), err
}

// review is the summary of the recording at path, under its path, against the committed recording at against when
// there is one, with the recorder's report beside it.
func review(path, against string) (string, error) {
	recording, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	var previous []byte
	if against != "" {
		previous, err = os.ReadFile(against)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
	}
	summary, err := replay.ReviewRecording(recording, previous)
	if err != nil {
		return "", err
	}
	var out strings.Builder
	fmt.Fprintf(&out, "== %s\n%s", path, summary)
	err = writeReport(&out, path)
	return out.String(), err
}

// writeReport adds the recorder's report beside the recording at path, if there is one: what replay.ReviewReport
// selects for a reviewer. Approve refuses a recording whose report is missing or counts a lost observation.
func writeReport(out *strings.Builder, path string) error {
	report, err := replay.ReadReport(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	out.WriteString(replay.ReviewReport(report).String())
	return nil
}
