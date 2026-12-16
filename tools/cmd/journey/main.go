// Command journey runs the app's Android journeys (android/journeys) on the device ANDROID_SERIAL names, where the app
// they drive is installed: it installs the journeys' test APK, runs it with am instrument, and judges the run from its
// report, since am exits 0 whatever its tests did. It passes the journeys the app's package, which their own build
// cannot name. The test APK carries no server, so it needs no read (tools/cmd/product); the app's install is the dev
// task's, after its read. -class runs one journey alone and -not-class all but one, so a task can give each journey
// the install it starts from. -keypad-port passes the journeys the port of the replay account's keypad (proposal
// 0045), where they ask the phone its number and type the code the app shows.
//
//	journey -test test.apk -id test-package -app app-package [-class journey] [-not-class journey]
//	        [-keypad-port port] [-dry-run] [-verbose] [-yes]
//
// It exits 1 when a journey fails or the run does not finish, and 2 when it cannot run.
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
	os.Exit(run(context.Background(), os.Getenv("ANDROID_SERIAL"), command.Run, os.Args[1:], os.Stdout, os.Stderr))
}

// run is journey with args, on the device serial names, running each command through runner. It returns the exit
// code.
func run(ctx context.Context, serial string, runner command.Runner, args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("journey", flag.ContinueOnError)
	flags.SetOutput(stderr)
	j := Journeys{Serial: serial, Runner: runner, Out: stdout, Log: stderr}
	flags.StringVar(&j.Test, "test", "", "the journeys' test APK, as the build writes it")
	flags.StringVar(&j.ID, "id", "", "the journeys' package, whose instrumentation runs")
	flags.StringVar(&j.App, "app", "", "the app's package, which the journeys open")
	flags.StringVar(&j.Class, "class", "", "one journey's class, the only one to run")
	flags.StringVar(&j.NotClass, "not-class", "", "one journey's class, which the run leaves out")
	flags.StringVar(&j.KeypadPort, "keypad-port", "", "the replay account's keypad port, which the journeys ask")
	flags.BoolVar(&j.DryRun, "dry-run", false, "print each command it would run, and run none")
	flags.BoolVar(&j.Verbose, "verbose", false, "print each command as it runs")
	flags.Bool("yes", false, "accepted for the tools' common contract; this command never prompts")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	if flags.NArg() > 0 {
		_, _ = fmt.Fprintln(stderr, "journey: takes no arguments, only flags:", flags.Args())
		return 2
	}
	return j.Run(ctx)
}
