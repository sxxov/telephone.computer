// Command deploy is `mise run deploy:staging`: it deploys main's commit, as committed, to staging-v3 (server/fly.toml),
// whatever the folder it runs in holds. flyctl uploads the folder it runs in as the build context, so run in a checkout
// it shipped uncommitted edits and the checked-out branch: on 2026-11-04 a release went out with a migration 0004 main
// never had, and main's next release refused to boot over the control database that release had migrated. So deploy
// exports main's commit (git archive of refs/heads/main) into a temporary folder, runs flyctl there as the task did in
// the repository's root, and removes the folder. flyctl reads fly.toml's ignorefile, server/Dockerfile.dockerignore,
// from the export as it did from the root, so the build context holds the same paths, as main holds them.
//
// The image is labelled with the commit's first 12 hex digits, so `fly releases --image` names the commit each release
// shipped. The label is fixed in length, whatever core.abbrev says or the repository grows to.
//
//	deploy [-dry-run] [-verbose] [-yes]
package main

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/git"
)

// labelLength is how many of the commit's hex digits label the image.
const labelLength = 12

// Options are the command's flags.
type Options struct {
	// DryRun prints main's commit and the flyctl command, and exports and deploys nothing.
	DryRun bool
	// Verbose runs flyctl with --verbose.
	Verbose bool
}

// flyctl runs flyctl with args in dir.
type flyctl func(ctx context.Context, dir string, args ...string) error

func main() {
	var opts Options
	flag.BoolVar(&opts.DryRun, "dry-run", false, "print main's commit and the flyctl command, and deploy nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "run flyctl with --verbose")
	flag.Bool("yes", false, "accepted for the tools' common contract; flyctl asks only on a TTY")
	flag.Parse()
	// Ctrl-C reaches flyctl too, in the terminal's foreground process group, and flyctl winds its deploy down itself:
	// this process lives until flyctl exits, to remove the export.
	signal.Notify(make(chan os.Signal, 1), os.Interrupt, syscall.SIGTERM)
	if err := deploy(context.Background(), ".", opts, os.Stdout, fly); err != nil {
		fmt.Fprintln(os.Stderr, "deploy:", err)
		os.Exit(1)
	}
}

// fly is flyctl itself, at mise.toml's pin, on the terminal.
func fly(ctx context.Context, dir string, args ...string) error {
	spec := command.Spec{Dir: dir, Stdin: os.Stdin, Stdout: os.Stdout, Stderr: os.Stderr}
	return command.Run(ctx, spec, "fly", args...)
}

// deploy runs fly on main's commit in repo, exported into a folder of its own, and removes the folder once fly returns.
// It resolves main once, so a merge meanwhile changes neither the tree nor its label.
func deploy(ctx context.Context, repo string, opts Options, out io.Writer, fly flyctl) (err error) {
	commit, err := git.Output(repo, "rev-parse", "--verify", "refs/heads/main^{commit}")
	if err != nil {
		return fmt.Errorf("refs/heads/main is no commit here, and only main ships: %w", err)
	}
	subject, err := git.Output(repo, "log", "-1", "--format=%s", commit)
	if err != nil {
		return err
	}
	label := commit[:labelLength]
	args := []string{"deploy", "--config", "server/fly.toml", "--remote-only", "--ha=false", "--image-label", label}
	if opts.Verbose {
		args = append(args, "--verbose")
	}
	_, _ = fmt.Fprintf(out, "deploy: main at %s, %s\n", label, subject)
	if opts.DryRun {
		_, _ = fmt.Fprintf(out, "deploy: would export it and run there: fly %s\n", strings.Join(args, " "))
		return nil
	}
	dir, err := os.MkdirTemp("", "deploy-staging-")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, os.RemoveAll(dir)) }()
	tarball, err := git.Raw(repo, nil, "archive", "--format=tar", commit)
	if err != nil {
		return err
	}
	if err := command.Run(ctx, command.Spec{Dir: dir, Stdin: bytes.NewReader(tarball)}, "tar", "-xf", "-"); err != nil {
		return err
	}
	return fly(ctx, dir, args...)
}
