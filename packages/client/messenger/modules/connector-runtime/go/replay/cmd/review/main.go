// Command review prints the diff summary of a scrubbed recording, the step a
// person takes before a recording is committed (RFC §9.2), and with -approve
// stamps the recording's exact bytes as reviewed.
//
//	go run ./replay/cmd/review [-against committed.jsonl] recording.jsonl
//	go run ./replay/cmd/review -approve -reviewer NAME recording.jsonl
package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"sort"
	"time"

	"telephone.computer/connector-runtime/replay"
)

func main() {
	against := flag.String("against", "", "the committed recording this one replaces")
	approve := flag.Bool("approve", false, "stamp the recording as reviewed, after reading the summary")
	reviewer := flag.String("reviewer", "", "who reviewed the summary (required with -approve)")
	flag.Parse()
	if flag.NArg() != 1 {
		fmt.Fprintln(os.Stderr, "usage: review [-against committed.jsonl] [-approve -reviewer NAME] recording.jsonl")
		os.Exit(2)
	}
	if err := run(flag.Arg(0), *against, *approve, *reviewer); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(path, against string, approve bool, reviewer string) error {
	recording, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var previous []byte
	if against != "" {
		previous, err = os.ReadFile(against)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	review, err := replay.ReviewRecording(recording, previous)
	if err != nil {
		return err
	}
	fmt.Print(review)
	if err := printReport(replay.ReportPath(path)); err != nil {
		return err
	}
	if !approve {
		return nil
	}
	if err := replay.Approve(path, reviewer, time.Now()); err != nil {
		return err
	}
	fmt.Printf("stamped %s.review for %s\n", path, reviewer)
	return nil
}

// printReport shows the recorder's report beside the recording, if there is
// one: what replay.ReviewReport selects for a reviewer. Approve refuses a
// recording whose report is missing or counts a lost observation.
func printReport(path string) error {
	raw, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	var report map[string]int
	if err := json.Unmarshal(raw, &report); err != nil {
		return err
	}
	findings := replay.ReviewReport(report)
	fmt.Println("recorder report:")
	printCounts("kept verbatim", findings.Kept)
	printCounts("kept as a size", findings.Sizes)
	printCounts("dropped", findings.Dropped)
	fmt.Printf("  observations lost: %d\n", findings.Failures)
	return nil
}

func printCounts(what string, counts map[string]int) {
	paths := make([]string, 0, len(counts))
	for path := range counts {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	fmt.Printf("  %s: %d fields\n", what, len(paths))
	for _, path := range paths {
		fmt.Printf("    %6d  %s\n", counts[path], path)
	}
}
