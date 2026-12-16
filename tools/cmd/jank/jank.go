package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/instrument"
)

// build is the one Gradle run of a jank run: the app's benchmark build and the harness's test APK, which drives it.
// Its products are the BuildConfig.java the read takes and the two APKs adb installs.
var build = []string{"gradle", "--no-daemon", "-p", "android", ":app:assembleBenchmark", ":benchmark:assembleBenchmark"}

// read is tools/cmd/product's read of the app's build, as go run runs it from the repository's root. It never passes
// -dev: a benchmark build talks to [env]'s server alone.
var read = []string{"go", "run", "./tools/cmd/product"}

// deviceResults is the folder, on the device, the harness writes its results to, by the harness's package: its own
// media folder, which Gradle's connected tests use as well, so the test app may write it.
const deviceResults = "/sdcard/Android/media/%s/additional_test_output"

// emulators are the serials adb gives an emulator. Macrobenchmark refuses to run on one unless told, and then marks
// every result EMULATOR_: an emulator's frame times are relative, not a phone's. It is told only there, so on a phone
// every error it finds stands.
const emulators = "emulator-"

// Harness is one jank run: what it builds, where, on which device, and how it runs each command.
type Harness struct {
	// Dir is the repository's root, where each command runs and each path is from.
	Dir string
	// Serial is the device adb runs the harness on, as ANDROID_SERIAL names it.
	Serial string
	// Config is the app's benchmark BuildConfig.java, which the read takes; App and Test are the APKs build writes.
	Config, App, Test string
	// ID is the harness's package, whose instrumentation am instrument runs.
	ID string
	// Results is the folder the harness's results are pulled into.
	Results string
	// DryRun prints each command and runs none; Verbose prints each command as it runs.
	DryRun, Verbose bool
	Run             command.Runner
	// Out takes the harness's report; Log takes the commands and why a run failed.
	Out, Log io.Writer
}

// RunTests runs the harness and returns the exit code: 0 when every test of the harness passed, 1 when the build, its
// read, an install or the harness fails, and 2 when the run is not set up. It deletes every product before the build,
// so a build that writes one elsewhere leaves none, and the run stops rather than reads or installs an old one; and it
// installs the APKs only once the read passes the build that wrote them.
func (h Harness) RunTests(ctx context.Context) int {
	for name, value := range map[string]string{"-config": h.Config, "-app": h.App, "-test": h.Test, "-id": h.ID,
		"-results": h.Results} {
		if value == "" {
			return h.fail(2, "name "+name)
		}
	}
	if h.Serial == "" {
		return h.fail(2, "ANDROID_SERIAL names no device: set it to the serial adb devices lists")
	}
	products := []string{h.Config, h.App, h.Test}
	for _, path := range append(products, h.Results) {
		h.say("rm", "-rf", path)
		if err := h.remove(path); err != nil {
			return h.fail(2, err.Error())
		}
	}
	if err := h.runCommand(ctx, nil, build...); err != nil {
		return h.fail(1, err.Error())
	}
	for _, path := range products {
		if _, err := os.Stat(filepath.Join(h.Dir, path)); err != nil && !h.DryRun {
			return h.fail(1, "the build wrote no "+path+", so it built the app somewhere else: nothing to read or install")
		}
	}
	if err := h.runCommand(ctx, nil, append(read, h.Config)...); err != nil {
		return h.fail(1, "tools/cmd/product refuses the app's build, so nothing is installed: "+err.Error())
	}
	out := fmt.Sprintf(deviceResults, h.ID)
	for _, args := range [][]string{
		{"install", "-r", h.App},
		{"install", "-r", "-t", h.Test},
		{"shell", "rm", "-rf", out},
		{"shell", "mkdir", "-p", out},
	} {
		if err := h.runADB(ctx, nil, args...); err != nil {
			return h.fail(1, err.Error())
		}
	}
	var listed bytes.Buffer
	if err := h.runADB(ctx, &listed, "shell", "pm", "list", "instrumentation"); err != nil {
		return h.fail(1, err.Error())
	}
	component, why := instrument.FindRunner(listed.String(), h.ID)
	if h.DryRun {
		component = h.ID + "/<its runner, as pm list instrumentation lists it>"
	} else if why != "" {
		return h.fail(1, why)
	}
	amInstrument := []string{"shell", "am", "instrument", "-w", "-r"}
	if strings.HasPrefix(h.Serial, emulators) {
		amInstrument = append(amInstrument, "-e", "androidx.benchmark.suppressErrors", "EMULATOR")
	}
	amInstrument = append(amInstrument, "-e", "additionalTestOutputDir", out, component)
	var report bytes.Buffer
	ran := h.runADB(ctx, io.MultiWriter(h.Out, &report), amInstrument...)
	pulled := h.pull(ctx, out)
	switch {
	case h.DryRun:
		return 0
	case ran != nil:
		return h.fail(1, "the harness did not finish: "+ran.Error())
	}
	if why := instrument.FindFailure(report.String()); why != "" {
		return h.fail(1, why)
	}
	if pulled != nil {
		return h.fail(1, "the harness passed, but its results stayed on the device: "+pulled.Error())
	}
	_, _ = fmt.Fprintln(h.Log, "jank: results in", h.Results)
	return 0
}

// pull copies the harness's results from out, on the device, into Results, a folder adb makes.
func (h Harness) pull(ctx context.Context, out string) error {
	if !h.DryRun {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(h.Dir, h.Results)), 0o755); err != nil {
			return err
		}
	}
	return h.runADB(ctx, nil, "pull", out, h.Results)
}

// remove deletes path, a file or a folder, from Dir, unless the run is dry.
func (h Harness) remove(path string) error {
	if h.DryRun {
		return nil
	}
	return os.RemoveAll(filepath.Join(h.Dir, path))
}

// runADB runs adb with args on Serial's device.
func (h Harness) runADB(ctx context.Context, stdout io.Writer, args ...string) error {
	return h.runCommand(ctx, stdout, append([]string{"adb", "-s", h.Serial}, args...)...)
}

// runCommand runs words in Dir, its output to stdout, or Log when nil, unless the run is dry.
func (h Harness) runCommand(ctx context.Context, stdout io.Writer, words ...string) error {
	h.say(words...)
	if h.DryRun {
		return nil
	}
	if stdout == nil {
		stdout = h.Log
	}
	return h.Run(ctx, command.Spec{Dir: h.Dir, Stdout: stdout, Stderr: h.Log}, words[0], words[1:]...)
}

// say prints words as a command line, when the run is dry or verbose.
func (h Harness) say(words ...string) {
	if h.DryRun || h.Verbose {
		_, _ = fmt.Fprintln(h.Log, "jank: $", command.FormatLine(words...))
	}
}

// fail says why the run failed and returns code.
func (h Harness) fail(code int, why string) int {
	_, _ = fmt.Fprintln(h.Log, "jank:", why)
	return code
}
