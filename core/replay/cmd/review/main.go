// Command review prints the diff summary of each scrubbed recording waiting for a stamp, the step a person takes before
// a recording is committed (RFC §9.2), and with -approve stamps each one's exact bytes as reviewed. Output made from a
// recording, a replay's golden, is printed whole and stamped the same way. A folder stands for every recording and
// golden under it that the Approver's stamp does not cover, so what is read is everything stamped.
//
//	go run ./core/replay/cmd/review [-against committed.jsonl] recording.jsonl
//	go run ./core/replay/cmd/review core/networks/whatsapp/testdata
//	go run ./core/replay/cmd/review -approve -reviewer NAME core/networks/whatsapp/testdata/app-sends
//	go run ./core/replay/cmd/review -approve -reviewer NAME core/replay/testdata/whatsapp
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"telephone.computer/core/replay"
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

// run reviews the recordings args name (waiting), each summary under its path, and stamps each with -approve.
func run(out io.Writer, args []string, against string, approve bool, reviewer string) error {
	paths, err := waiting(args)
	if err != nil {
		return err
	}
	if against != "" && len(paths) != 1 {
		return fmt.Errorf("review: -against compares one recording, and %d wait", len(paths))
	}
	for _, path := range paths {
		summary, stamp := review, replay.Approve
		if filepath.Ext(path) == golden {
			summary, stamp = whole, replay.ApproveOutput
		}
		text, err := summary(path, against)
		if err == nil {
			_, err = io.WriteString(out, text)
		}
		if err == nil && approve {
			err = stamp(path, reviewer, time.Now())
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

// golden is the extension of output made from a recording, which the Approver stamps too.
const golden = ".golden"

// waiting are the files args name: each file as given, and every recording (.jsonl) and golden under each folder that
// the Approver's stamp does not cover. A folder where none waits names none; no file at all is an error.
func waiting(args []string) ([]string, error) {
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
			ext := filepath.Ext(path)
			if err == nil && !entry.IsDir() && (ext == ".jsonl" || ext == golden) && replay.CheckReviewed(path) != nil {
				paths = append(paths, path)
			}
			return err
		})
		if err != nil {
			return nil, err
		}
	}
	if len(paths) == 0 {
		return nil, errors.New("review: no recording waits for a stamp")
	}
	slices.Sort(paths)
	return slices.Compact(paths), nil
}

// whole is the golden at path, under its path, all of it: what its stamp covers, which nothing decodes to summarise.
func whole(path, _ string) (string, error) {
	output, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("== %s\n%s", path, output), nil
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
	findings := replay.ReviewReport(report)
	out.WriteString("recorder report:\n")
	writeCounts(out, "kept verbatim", findings.Kept)
	writeCounts(out, "kept as a size", findings.Sizes)
	writeCounts(out, "dropped", findings.Dropped)
	fmt.Fprintf(out, "  observations lost: %d\n", findings.Failures)
	return nil
}

func writeCounts(out *strings.Builder, what string, counts map[string]int) {
	paths := slices.Sorted(maps.Keys(counts))
	fmt.Fprintf(out, "  %s: %d fields\n", what, len(paths))
	for _, path := range paths {
		fmt.Fprintf(out, "    %6d  %s\n", counts[path], path)
	}
}
