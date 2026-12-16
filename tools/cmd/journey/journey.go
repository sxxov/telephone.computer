package main

import (
	"bytes"
	"context"
	"fmt"
	"io"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/instrument"
)

// Journeys is one run of the installed journeys: which, on which device, against which app, and how it runs each
// command.
type Journeys struct {
	// Serial is the device adb runs them on, as ANDROID_SERIAL names it.
	Serial string
	// Test is the journeys' test APK; ID is its package, App the app's.
	Test, ID, App string
	// Class is the one journey to run, and NotClass one to leave out, each by its class's full name; with neither, every
	// journey runs.
	Class, NotClass string
	// KeypadPort is the loopback port of the replay account's keypad, which a replay build's core opens, or "" when the
	// run gives the journeys none.
	KeypadPort string
	// DryRun prints each command and runs none; Verbose prints each command as it runs.
	DryRun, Verbose bool
	Runner          command.Runner
	// Out takes the journeys' report; Log takes the commands and why a run failed.
	Out, Log io.Writer
}

// Run runs every journey, Class alone or all but NotClass, and returns the exit code: 0 when the run ran at least one
// and every one passed, 1 when one failed or the run did not finish, and 2 when it is not set up.
func (j Journeys) Run(ctx context.Context) int {
	switch {
	case j.Test == "" || j.ID == "" || j.App == "":
		return j.fail(2, "name -test, -id and -app")
	case j.Serial == "":
		return j.fail(2, "ANDROID_SERIAL names no device: set it to the serial adb devices lists")
	}
	if err := j.runADB(ctx, nil, "install", "-r", "-t", j.Test); err != nil {
		return j.fail(1, err.Error())
	}
	var listed bytes.Buffer
	if err := j.runADB(ctx, &listed, "shell", "pm", "list", "instrumentation"); err != nil {
		return j.fail(1, err.Error())
	}
	component, why := instrument.FindRunner(listed.String(), j.ID)
	if j.DryRun {
		component = j.ID + "/<its runner, as pm list instrumentation lists it>"
	} else if why != "" {
		return j.fail(1, why)
	}
	words := []string{"shell", "am", "instrument", "-w", "-r", "-e", "app", j.App}
	if j.Class != "" {
		words = append(words, "-e", "class", j.Class)
	}
	if j.NotClass != "" {
		words = append(words, "-e", "notClass", j.NotClass)
	}
	if j.KeypadPort != "" {
		words = append(words, "-e", "keypadPort", j.KeypadPort)
	}
	var report bytes.Buffer
	ran := j.runADB(ctx, io.MultiWriter(j.Out, &report), append(words, component)...)
	switch {
	case j.DryRun:
		return 0
	case ran != nil:
		return j.fail(1, "the journeys did not finish: "+ran.Error())
	}
	if why := instrument.FindFailure(report.String()); why != "" {
		return j.fail(1, why)
	}
	return 0
}

// runADB runs adb with args on Serial's device, its output to stdout, or Log when nil, unless the run is dry.
func (j Journeys) runADB(ctx context.Context, stdout io.Writer, args ...string) error {
	words := append([]string{"adb", "-s", j.Serial}, args...)
	if j.DryRun || j.Verbose {
		_, _ = fmt.Fprintln(j.Log, "journey: $", command.FormatLine(words...))
	}
	if j.DryRun {
		return nil
	}
	if stdout == nil {
		stdout = j.Log
	}
	return j.Runner(ctx, command.Spec{Stdout: stdout, Stderr: j.Log}, words[0], words[1:]...)
}

// fail says why the run failed and returns code.
func (j Journeys) fail(code int, why string) int {
	_, _ = fmt.Fprintln(j.Log, "journey:", why)
	return code
}
