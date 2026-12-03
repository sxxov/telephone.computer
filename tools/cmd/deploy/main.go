// Command deploy is `mise run deploy:staging`: it deploys main's commit, as committed, to staging-v3 (server/fly.toml),
// whatever the folder it runs in holds. flyctl uploads the folder it runs in as the build context, so run in a checkout
// it shipped uncommitted edits and the checked-out branch: on 2026-11-04 a release went out with a migration 0004 main
// never had, and main's next release refused to boot over the control database that release had migrated. So deploy
// exports main's commit (git.Commit.Export) and runs flyctl's release (flyctl.BuildRelease) in the export, as the task
// ran it in the repository's root. flyctl reads fly.toml's ignorefile, server/Dockerfile.dockerignore, from the export
// as it did from the root, so the build context holds the same paths, as main holds them.
//
// The image is tagged with the commit (flyctl.FormatReleaseTag), so `fly releases --image` names the commit each
// release shipped.
//
//	deploy [-dry-run] [-verbose] [-yes]
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"slices"
	"syscall"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/flyctl"
	"telephone.computer/tools/internal/git"
)

// Options are the command's flags.
type Options struct {
	// DryRun prints main's commit and the flyctl command, and exports and deploys nothing.
	DryRun bool
	// Verbose runs flyctl with --verbose.
	Verbose bool
}

func main() {
	var opts Options
	flag.BoolVar(&opts.DryRun, "dry-run", false, "print main's commit and the flyctl command, and deploy nothing")
	flag.BoolVar(&opts.Verbose, "verbose", false, "run flyctl with --verbose")
	flag.Bool("yes", false, "accepted for the tools' common contract; flyctl asks only on a TTY")
	flag.Parse()
	// Ctrl-C reaches flyctl too, in the terminal's foreground process group, and flyctl winds its deploy down itself:
	// this process lives until flyctl exits, to remove the export.
	signal.Notify(make(chan os.Signal, 1), os.Interrupt, syscall.SIGTERM)
	if err := deploy(context.Background(), ".", opts, os.Stdout, command.Run); err != nil {
		fmt.Fprintln(os.Stderr, "deploy:", err)
		os.Exit(1)
	}
}

// deploy runs flyctl, at mise.toml's pin and on the terminal, through run in an export of main's commit in repo. It
// resolves main once, so a merge meanwhile changes neither the tree nor its label.
func deploy(ctx context.Context, repo string, opts Options, out io.Writer, run command.Runner) error {
	commit, err := git.ResolveCommit(repo, "refs/heads/main")
	if err != nil {
		return fmt.Errorf("refs/heads/main is no commit here, and only main ships: %w", err)
	}
	args := flyctl.BuildRelease(commit)
	if opts.Verbose {
		args = append(args, "--verbose")
	}
	_, _ = fmt.Fprintf(out, "deploy: main at %s, %s\n", commit.FormatLabel(), commit.Subject)
	if opts.DryRun {
		_, _ = fmt.Fprintf(out, "deploy: would export it and run there: %s\n",
			command.FormatLine(slices.Concat([]string{"fly"}, args)...))
		return nil
	}
	return commit.Export(repo, func(tree string) error {
		return run(ctx, command.Spec{Dir: tree, Stdin: os.Stdin, Stdout: os.Stdout, Stderr: os.Stderr}, "fly", args...)
	})
}
