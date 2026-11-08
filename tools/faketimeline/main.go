// Command faketimeline writes the fake timeline stream that both apps' timeline spikes play (RFC 13, track U): what
// ObserveTimeline sends of one busy group chat as the core's own store writes it, as core.v1.ObserveTimelineResponse
// messages, each after its length as a varint (protodelim). It writes the chat into a core.sqlite of its own, opened
// by core/store, event by event: older pages at the top, arrivals and sends at the bottom, the sends' ticks moving,
// late rows between two others, edits that change a row's height, and deletes, until the chat holds -rows rows. The
// stream is a snapshot of the newest rows, then each event's update. The texts are synthetic, and the same seed writes
// the same bytes. An app's test target reads the file and hands each update to the generated client through its
// transport, so the stream reaches the list as the core's would.
//
//	faketimeline [-o path] [-rows n] [-seed n] [-verbose] [-dry-run] [-yes]
package main

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"telephone.computer/core/store"
)

// The spikes' stream, the flags' defaults: the chat of mixed rows that RFC 13's track U plays, from one seed, written
// where both spikes' builds read it.
const (
	spikeRows = 10_000
	spikeSeed = 1
	spikeFile = ".build/faketimeline/timeline.pb"
)

func main() {
	out := flag.String("o", spikeFile, "the file to write, its folder created if need be")
	rows := flag.Int("rows", spikeRows, "how many rows the chat holds at the end of the stream")
	seed := flag.Uint64("seed", spikeSeed, "the seed: the same seed writes the same stream")
	verbose := flag.Bool("verbose", false, "print each update's kind and size")
	dryRun := flag.Bool("dry-run", false, "print what the stream holds, and write nothing")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	if *rows < 2*pageRows {
		fmt.Fprintf(os.Stderr, "faketimeline: -rows is %d; a stream needs at least %d\n", *rows, 2*pageRows)
		os.Exit(2)
	}
	frames, err := generate(context.Background(), *seed, *rows)
	if err != nil {
		fmt.Fprintln(os.Stderr, "faketimeline:", err)
		os.Exit(1)
	}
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

// generate runs Generate on a core.sqlite in a temporary folder, which it removes.
func generate(ctx context.Context, seed uint64, rows int) (_ []Frame, err error) {
	dir, err := os.MkdirTemp("", "faketimeline")
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(dir)) }()
	s, err := store.Open(ctx, filepath.Join(dir, "core.sqlite"))
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, s.Close()) }()
	return Generate(ctx, s, seed, rows)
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
	for kind := Snapshot; kind <= Delete; kind++ {
		if kind > Snapshot {
			_, _ = fmt.Fprint(w, ", ")
		}
		_, _ = fmt.Fprintf(w, "%d %s", count[kind], kind)
	}
	where := "to " + out
	if dryRun {
		where = "written nowhere (-dry-run)"
	}
	_, _ = fmt.Fprintf(w, "), %d rows at the end, %d bytes, %s\n", rows, size, where)
}
