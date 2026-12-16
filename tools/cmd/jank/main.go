// Command jank runs the timeline jank harness (RFC 9.3) on the device ANDROID_SERIAL names: Macrobenchmark's
// FrameTimingMetric over the app's benchmark build, driven by android/benchmark's test APK. It builds both APKs in one
// Gradle run, reads the server the app's build carries (tools/cmd/product), installs the two APKs that run wrote with
// adb, runs the harness with am instrument, and pulls its results. Nothing builds between the read and the run, so the
// build on the device is the one the read saw: Gradle's connected tests would build and install it again, unread.
//
//	jank -config BuildConfig.java -app app.apk -test test.apk -id test-package -results dir [-dry-run] [-verbose] [-yes]
//
// It exits 1 when the read refuses the build or the harness fails, and 2 when it cannot run.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"

	"telephone.computer/tools/internal/command"
)

func main() {
	os.Exit(run(context.Background(), ".", os.Getenv("ANDROID_SERIAL"), command.Run, os.Args[1:], os.Stdout,
		os.Stderr))
}

// run is jank with args, in dir, on the device serial names, running each command through runner. It returns the exit
// code.
func run(ctx context.Context, dir, serial string, runner command.Runner, args []string, stdout,
	stderr io.Writer) int {
	flags := flag.NewFlagSet("jank", flag.ContinueOnError)
	flags.SetOutput(stderr)
	h := Harness{Dir: dir, Serial: serial, Run: runner, Out: stdout, Log: stderr}
	flags.StringVar(&h.Config, "config", "", "the app's benchmark BuildConfig.java, whose server tools/cmd/product reads")
	flags.StringVar(&h.App, "app", "", "the app's benchmark APK, as the build writes it")
	flags.StringVar(&h.Test, "test", "", "the harness's test APK, as the build writes it")
	flags.StringVar(&h.ID, "id", "", "the harness's package, whose instrumentation runs")
	flags.StringVar(&h.Results, "results", "", "the folder the harness's results are pulled into")
	flags.BoolVar(&h.DryRun, "dry-run", false, "print each command it would run, and run none")
	flags.BoolVar(&h.Verbose, "verbose", false, "print each command as it runs")
	flags.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	if flags.NArg() > 0 {
		_, _ = fmt.Fprintln(stderr, "jank: takes no arguments, only flags:", flags.Args())
		return 2
	}
	return h.RunTests(ctx)
}
