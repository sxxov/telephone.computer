package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

// The products of a run, as the task names them, and the harness's package.
const (
	config  = "android/app/build/generated/source/buildConfig/benchmark/computer/telephone/app/BuildConfig.java"
	app     = "android/app/build/outputs/apk/benchmark/app-benchmark.apk"
	test    = "android/benchmark/build/outputs/apk/benchmark/benchmark-benchmark.apk"
	id      = "computer.telephone.benchmark"
	results = "android/benchmark/build/outputs/jank"
	phone   = "0A1B2C3D"
	outDir  = "/sdcard/Android/media/computer.telephone.benchmark/additional_test_output"
)

// flags are a run's flags, as test:android-jank passes them.
var flags = []string{"-config", config, "-app", app, "-test", test, "-id", id, "-results", results}

// device is what the fake build and device do: the files the build writes, whether the read refuses, and the report
// am instrument prints, from testdata.
type device struct {
	writes  map[string]string
	refuses bool
	report  string
}

// built is a build that writes every product, fresh.
var built = map[string]string{config: "fresh", app: "fresh", test: "fresh"}

// fakeRunner records each command, as fixture.FakeRunner does, and answers as d says: gradle writes d's files, the read
// fails when d refuses, and adb's pm and am print the device's answers.
func (d device) fakeRunner(t *testing.T, dir string, ran *[]fixture.RunnerCall) command.Runner {
	record := fixture.FakeRunner(t, ran)
	return func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		if err := record(ctx, spec, name, args...); err != nil {
			return err
		}
		words := strings.Join(append([]string{name}, args...), " ")
		switch {
		case name == "gradle":
			fixture.Write(t, dir, d.writes)
		case strings.HasPrefix(words, strings.Join(read, " ")) && d.refuses:
			return &command.Error{Args: append([]string{name}, args...), Err: errors.New("exit status 1")}
		case strings.Contains(words, "pm list instrumentation"):
			_, err := spec.Stdout.Write(readTestdata(t, "instrumentation.txt"))
			return err
		case strings.Contains(words, "am instrument"):
			_, err := io.WriteString(spec.Stdout, d.report)
			return err
		}
		return nil
	}
}

func readTestdata(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

// runHarness runs jank with args in a folder that holds an earlier build's products and results, on serial's device as
// d says. It returns the exit code, the commands it ran, and what it wrote to stderr.
func runHarness(t *testing.T, d device, serial string, args ...string) (int, []fixture.RunnerCall, string) {
	t.Helper()
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{config: "old", app: "old", test: "old", results + "/old.json": "old"})
	var ran []fixture.RunnerCall
	var stdout, stderr bytes.Buffer
	code := run(t.Context(), dir, serial, d.fakeRunner(t, dir, &ran), args, &stdout, &stderr)
	return code, ran, stderr.String()
}

// formatLines returns the commands ran ran, each as one line.
func formatLines(ran []fixture.RunnerCall) []string {
	var all []string
	for _, r := range ran {
		all = append(all, strings.Join(r.Args, " "))
	}
	return all
}

// A run builds once, with every product of an earlier build deleted first, reads the server the build it just wrote
// carries, and only then installs the two APKs that build wrote and runs the harness: nothing builds after the read.
func TestARunInstallsTheBuildItRead(t *testing.T) {
	code, ran, stderr := runHarness(t, device{writes: built, report: string(readTestdata(t, "passed.txt"))}, "emulator-5600",
		flags...)
	if code != 0 {
		t.Fatalf("exit %d; want 0: %s", code, stderr)
	}
	adb := "adb -s emulator-5600 "
	want := []string{
		strings.Join(build, " "),
		"go run ./tools/cmd/https " + config,
		adb + "install -r " + app,
		adb + "install -r -t " + test,
		adb + "shell rm -rf " + outDir,
		adb + "shell mkdir -p " + outDir,
		adb + "shell pm list instrumentation",
		adb + "shell am instrument -w -r -e androidx.benchmark.suppressErrors EMULATOR -e additionalTestOutputDir " +
			outDir + " " + id + "/androidx.test.runner.AndroidJUnitRunner",
		adb + "pull " + outDir + " " + results,
	}
	if got := formatLines(ran); !slices.Equal(got, want) {
		t.Errorf("ran\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	for _, path := range []string{config, app, test, results + "/old.json"} {
		if _, ok := ran[0].Files[path]; ok {
			t.Errorf("the build ran with %s an earlier build left", path)
		}
	}
}

// A read that refuses the build stops the run before adb touches the device, and so does a build that writes a
// product elsewhere, which leaves none for the read: the earlier one is gone.
func TestARunInstallsNothingTheReadDidNotPass(t *testing.T) {
	for _, c := range []struct {
		name string
		d    device
		last string
	}{
		{"a refused read", device{writes: built, refuses: true}, "go run ./tools/cmd/https " + config},
		{"no BuildConfig", device{writes: map[string]string{app: "fresh", test: "fresh"}}, strings.Join(build, " ")},
		{"no app APK", device{writes: map[string]string{config: "fresh", test: "fresh"}}, strings.Join(build, " ")},
		{"no test APK", device{writes: map[string]string{config: "fresh", app: "fresh"}}, strings.Join(build, " ")},
	} {
		t.Run(c.name, func(t *testing.T) {
			code, ran, _ := runHarness(t, c.d, phone, flags...)
			if code != 1 {
				t.Errorf("exit %d; want 1", code)
			}
			if got := formatLines(ran); got[len(got)-1] != c.last {
				t.Errorf("ran %q; want it to stop after %q", got, c.last)
			}
		})
	}
}

// Macrobenchmark is told to run on an emulator, whose results it marks, and only there.
func TestOnlyAnEmulatorSuppressesMacrobenchmarksErrors(t *testing.T) {
	for serial, suppresses := range map[string]bool{"emulator-5600": true, phone: false, "192.168.1.9:5555": false} {
		_, ran, _ := runHarness(t, device{writes: built, report: string(readTestdata(t, "passed.txt"))}, serial, flags...)
		at := slices.IndexFunc(formatLines(ran), func(line string) bool { return strings.Contains(line, "am instrument") })
		if at < 0 {
			t.Fatalf("%s: ran no am instrument: %q", serial, formatLines(ran))
		}
		if got := slices.Contains(ran[at].Args, "androidx.benchmark.suppressErrors"); got != suppresses {
			t.Errorf("%s: suppresses %v; want %v", serial, got, suppresses)
		}
	}
}

// The harness passes only when it ran a test and every test it started passed: am instrument exits 0 and ends its
// report with the runner's ok whatever its tests did, and even when it refuses the command. A test's status 2, which
// names a file Macrobenchmark wrote, is a report, not its end. The reports in testdata are am instrument's on Android
// 16, but passed.txt, which is stale.txt's run with the runner's own report of a pass for its end.
func TestTheReportDecidesTheRun(t *testing.T) {
	for _, c := range []struct {
		report string
		exit   int
	}{
		{string(readTestdata(t, "passed.txt")), 0},
		{string(readTestdata(t, "stale.txt")), 1},
		{string(readTestdata(t, "failed.txt")), 1},
		{string(readTestdata(t, "refused.txt")), 1},
		{"INSTRUMENTATION_RESULT: shortMsg=Process crashed.\nINSTRUMENTATION_CODE: 0\n", 1},
		{"INSTRUMENTATION_FAILED: computer.telephone.benchmark/androidx.test.runner.AndroidJUnitRunner\n" +
			"INSTRUMENTATION_CODE: -1\n", 1},
		{"INSTRUMENTATION_RESULT: stream=\n\nOK (0 tests)\n\n\nINSTRUMENTATION_CODE: -1\n", 1},
		{"INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS_CODE: -4\nINSTRUMENTATION_CODE: -1\n", 1},
		{"INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_CODE: -1\n", 1},
		{"INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS_CODE: 0\n", 1},
	} {
		code, _, stderr := runHarness(t, device{writes: built, report: c.report}, phone, flags...)
		if code != c.exit {
			t.Errorf("exit %d; want %d, on\n%s\n%s", code, c.exit, c.report[:min(len(c.report), 400)], stderr)
		}
	}
}

// The instrumentation am instrument runs is the one the device lists for the harness's package, alone.
func TestTheInstrumentationIsTheHarnesss(t *testing.T) {
	listed := string(readTestdata(t, "instrumentation.txt"))
	if got, why := findInstrumentRunner(listed, id); got != id+"/androidx.test.runner.AndroidJUnitRunner" || why != "" {
		t.Errorf("findInstrumentRunner = %q, %q", got, why)
	}
	for _, listed := range []string{"", "instrumentation:computer.telephone.benchmarks/x.Runner (target=a)\n",
		listed + "instrumentation:computer.telephone.benchmark/other.Runner (target=b)\n"} {
		if got, why := findInstrumentRunner(listed, id); why == "" {
			t.Errorf("findInstrumentRunner(%q) = %q; want a refusal", listed, got)
		}
	}
}

// A run is set up first: every flag named, no argument, and a device named, or it runs nothing.
func TestARunNotSetUpRunsNothing(t *testing.T) {
	for name, c := range map[string]struct {
		serial string
		args   []string
	}{
		"no serial":   {"", flags},
		"no -id":      {phone, flags[:len(flags)-4]},
		"an argument": {phone, append(slices.Clone(flags), "extra")},
		"a bad flag":  {phone, append(slices.Clone(flags), "-dev")},
	} {
		code, ran, _ := runHarness(t, device{writes: built}, c.serial, c.args...)
		if code != 2 || len(ran) != 0 {
			t.Errorf("%s: exit %d, ran %q; want 2 and nothing", name, code, formatLines(ran))
		}
	}
}

// -dry-run prints every command a run would run, the deletes included, and runs and deletes nothing.
func TestADryRunRunsNothing(t *testing.T) {
	dir := t.TempDir()
	fixture.Write(t, dir, map[string]string{config: "old"})
	var ran []fixture.RunnerCall
	var stdout, stderr bytes.Buffer
	code := run(t.Context(), dir, phone, fixture.FakeRunner(t, &ran), append([]string{"-dry-run"}, flags...), &stdout,
		&stderr)
	if code != 0 || len(ran) != 0 {
		t.Errorf("exit %d, ran %q; want 0 and nothing", code, formatLines(ran))
	}
	if _, err := os.Stat(filepath.Join(dir, config)); err != nil {
		t.Errorf("a dry run deleted %s: %v", config, err)
	}
	for _, want := range []string{"rm -rf " + config, strings.Join(build, " "), "https " + config,
		"install -r " + app, "am instrument"} {
		if !strings.Contains(stderr.String(), want) {
			t.Errorf("a dry run prints no %q:\n%s", want, stderr.String())
		}
	}
}
