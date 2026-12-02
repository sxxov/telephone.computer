// Command uncached runs, with -count=1, each test of the tools module that loads packages through go/packages
// (ListLoading). go list reads those packages in a process of its own, and go test reruns a cached test only when a
// file that the test's own process read inside its module has changed (cmd/go's computeTestInputsID). So check:test
// alone would pass such a test from a result cached before the packages it loads changed. The gate runs every test
// uncached. The task passes -timeout, go test's stop for a hung package, beside check:test's own.
//
//	uncached [-dry-run] [-verbose] [-yes] -timeout <duration>
package main

import (
	"context"
	"flag"
	"os"

	"telephone.computer/tools/internal/command"
)

func main() {
	r := Run{Patterns: []string{"./tools/..."}}
	flag.BoolVar(&r.DryRun, "dry-run", false, "print the go test command, and run nothing")
	flag.BoolVar(&r.Verbose, "verbose", false, "print the go test command before running it")
	flag.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	flag.DurationVar(&r.Timeout, "timeout", 0, "go test's -timeout, the stop for a hung package")
	flag.Parse()
	os.Exit(r.run(context.Background(), command.Run, os.Stdout, os.Stderr))
}
