// Command tidy keeps each workspace module's go.mod and go.sum tidy, and the workspace's go.work.sum complete.
//
// go mod tidy reads no go.work: a module that imports another workspace module cannot be tidied as it stands, and its
// requires end up written by hand. So tidy gives each module a replace directive to every workspace module it imports
// (go mod edit -replace, to the module's folder), and drops those it no longer imports; go mod tidy, run with
// GOWORK=off, then requires them at v0.0.0-00010101000000-000000000000 by itself. Then go work sync makes each module
// require what the workspace builds it with, so core/go.mod names every version the bound core ships even when tools
// or server chose it, and a bump that moves the core changes core/go.mod. Last it lists the workspace's module graph,
// so the go command writes into go.work.sum any sum the workspace needs beyond the modules' go.sum files. go.work.sum
// is committed beside go.work.
//
//	tidy [-check] [-dry-run] [-verbose] [-yes]
//
// -check changes no go.mod or go.sum and fails on any change tidy would make; it runs go work sync over a copy of the
// workspace. The go command adds missing sums to go.work.sum even then; the check fails when it did, until the file is
// committed.
//
// An interrupt or SIGTERM stops the go command it runs, and tidy removes what it made in the temporary folder.
package main

import (
	"context"
	"flag"
	"os"
	"os/signal"
	"syscall"

	"telephone.computer/tools/internal/workspace"
)

// Workspaces are the go.work files tidy covers. packages/go.work (v1's connector runtime) joins once its module is
// tidy on main: v1 takes edits only from its own tickets, so tidy may not make it so.
var Workspaces = []string{workspace.Default}

func main() {
	var tidy Tidy
	flag.BoolVar(&tidy.Check, "check", false, "change no go.mod or go.sum; fail on any change tidy would make")
	flag.BoolVar(&tidy.DryRun, "dry-run", false, "print the edits and commands tidy would run, and change nothing")
	flag.BoolVar(&tidy.Verbose, "verbose", false, "print each command as it runs")
	flag.Bool("yes", false, "accepted for the tools' common contract; tidy never prompts")
	flag.Parse()
	tidy.Root, tidy.Out = ".", os.Stdout
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	code := tidy.Run(ctx, Workspaces)
	stop()
	os.Exit(code)
}
