// Command faketimeline writes the fake timeline stream that both apps' timeline spikes play (RFC 13, track U): the
// updates ObserveTimeline would send for one busy group chat, as core.v1.ObserveTimelineResponse messages, each after
// its length as a varint (protodelim). A complete snapshot of the newest rows comes first. Then, interleaved until the
// chat holds -rows rows: older pages prepended at the top, arrivals and sends at the bottom, the sends' ticks moving,
// late rows inserted between two others, edits that change a row's height, and deletes. Every update after the
// snapshot is what core/store's Diff sends for the rows before and after its event. The texts are synthetic, and the
// same seed writes the same bytes. An app's test target reads the file and hands each update to the generated client
// through its transport, so the stream reaches the list as the core's would.
//
//	faketimeline [-o path] [-rows n] [-seed n] [-verbose] [-dry-run] [-yes]
package main

import (
	"bytes"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

func main() {
	out := flag.String("o", ".build/faketimeline/timeline.pb", "the file to write, its folder created if need be")
	rows := flag.Int("rows", 10_000, "how many rows the chat holds at the end of the stream")
	seed := flag.Uint64("seed", 1, "the seed: the same seed writes the same stream")
	verbose := flag.Bool("verbose", false, "print each update's kind and size")
	dryRun := flag.Bool("dry-run", false, "print what the stream holds, and write nothing")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	if *rows < 2*pageRows {
		fmt.Fprintf(os.Stderr, "faketimeline: -rows is %d; a stream needs at least %d\n", *rows, 2*pageRows)
		os.Exit(2)
	}
	frames := Generate(*seed, *rows)
	if *verbose {
		for i, frame := range frames {
			fmt.Printf("%d %s rows=%d changes=%d\n", i, frame.Kind, len(frame.Response.Rows),
				len(frame.Response.Changes))
		}
	}
	var file bytes.Buffer
	if err := Write(&file, frames); err != nil {
		fmt.Fprintln(os.Stderr, "faketimeline:", err)
		os.Exit(1)
	}
	if !*dryRun {
		if err := writeFile(*out, file.Bytes()); err != nil {
			fmt.Fprintln(os.Stderr, "faketimeline:", err)
			os.Exit(1)
		}
	}
	summarize(os.Stdout, frames, *rows, *out, file.Len(), *dryRun)
}

func writeFile(path string, b []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o644)
}

// summarize prints how many updates of each kind the stream holds, and where it went.
func summarize(w io.Writer, frames []Frame, rows int, out string, size int, dryRun bool) {
	count := map[Kind]int{}
	for _, frame := range frames {
		count[frame.Kind]++
	}
	_, _ = fmt.Fprintf(w, "faketimeline: %d updates (", len(frames))
	for kind := range kindNames {
		if kind > 0 {
			_, _ = fmt.Fprint(w, ", ")
		}
		_, _ = fmt.Fprintf(w, "%d %s", count[Kind(kind)], Kind(kind))
	}
	where := "to " + out
	if dryRun {
		where = "written nowhere (-dry-run)"
	}
	_, _ = fmt.Fprintf(w, "), %d rows at the end, %d bytes, %s\n", rows, size, where)
}
