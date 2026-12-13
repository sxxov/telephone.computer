// Command inbox writes a fake inbox as a new core.sqlite, so an app on a Simulator or an emulator shows chats with no
// account linked: a few chats of a network of the tool's own, direct and group, each holding a few synthetic messages,
// which the core reads as it reads any chat. It runs on this Mac and writes a file the app's core opens later, so no
// app build carries it. It refuses a file that is there: an app's own core.sqlite holds its session, and a running
// core sees only its own writes.
//
//	inbox [-o path] [-dry-run] [-yes]
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"telephone.computer/core/store"
)

func main() {
	out := flag.String("o", "core.sqlite", "the core.sqlite to make, with its folder if need be; it must not exist")
	dryRun := flag.Bool("dry-run", false, "print the chats it would write, and write nothing")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.Parse()
	if !*dryRun {
		if err := writeFile(context.Background(), *out, time.Now()); err != nil {
			fmt.Fprintln(os.Stderr, "inbox:", err)
			os.Exit(1)
		}
	}
	summarize(os.Stdout, *out, *dryRun)
}

// writeFile makes the core.sqlite at path through core/store, which migrates it as the app's core does, writes the
// inbox there with now as the newest message's time, and closes it, so the file holds every write and no WAL.
func writeFile(ctx context.Context, path string, now time.Time) (err error) {
	// core/store opens the file by a file: URI, which reads a relative path's first folder as a host.
	if path, err = filepath.Abs(path); err != nil {
		return err
	}
	if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("%s is there already, or cannot be read (%v); the inbox goes only into a new file", path, err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	s, err := store.Open(ctx, path)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, s.Close()) }()
	return Write(ctx, s, now)
}

// summarize prints the chats and where they went.
func summarize(w io.Writer, out string, dryRun bool) {
	where := "to " + out
	if dryRun {
		where = "written nowhere (-dry-run)"
	}
	_, _ = fmt.Fprintf(w, "inbox: %d chats, %s\n", len(chats), where)
}
