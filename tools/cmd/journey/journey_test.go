package main

import (
	"bytes"
	"context"
	"io"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/command"
	"telephone.computer/tools/internal/fixture"
)

const (
	test   = "android/journeys/build/outputs/apk/debug/journeys-debug.apk"
	id     = "computer.telephone.journeys"
	app    = "computer.telephone.messenger.v3"
	serial = "emulator-5556"
	listed = "instrumentation:computer.telephone.journeys/androidx.test.runner.AndroidJUnitRunner " +
		"(target=computer.telephone.journeys)\n"
	passed = "INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS_CODE: 0\n" +
		"INSTRUMENTATION_RESULT: stream=\n\nOK (1 test)\n\n\nINSTRUMENTATION_CODE: -1\n"
	failed = "INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS_CODE: -2\nINSTRUMENTATION_CODE: -1\n"
)

// runJourneys runs journey with args on serial's device, whose am instrument prints report. It returns the exit code
// and the commands it ran.
func runJourneys(t *testing.T, serial, report string, args ...string) (int, []string) {
	t.Helper()
	var ran []fixture.RunnerCall
	record := fixture.FakeRunner(t, &ran)
	runner := func(ctx context.Context, spec command.Spec, name string, args ...string) error {
		if err := record(ctx, spec, name, args...); err != nil {
			return err
		}
		words := strings.Join(args, " ")
		switch {
		case strings.Contains(words, "pm list instrumentation"):
			_, err := io.WriteString(spec.Stdout, listed)
			return err
		case strings.Contains(words, "am instrument"):
			_, err := io.WriteString(spec.Stdout, report)
			return err
		}
		return nil
	}
	var stdout, stderr bytes.Buffer
	code := run(t.Context(), serial, runner, args, &stdout, &stderr)
	var lines []string
	for _, r := range ran {
		lines = append(lines, strings.Join(r.Args, " "))
	}
	return code, lines
}

// The journeys are installed on the named device, then run by the runner it lists for their package, told the app's
// package; the report alone decides the exit, since am exits 0 on a failed test.
func TestTheReportDecidesTheRun(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		report string
		exit   int
	}{{passed, 0}, {failed, 1}, {"", 1}} {
		code, ran := runJourneys(t, serial, c.report, "-test", test, "-id", id, "-app", app)
		if code != c.exit {
			t.Errorf("exit %d on %q; want %d", code, c.report, c.exit)
		}
		want := "adb -s " + serial + " shell am instrument -w -r -e app " + app + " " + id +
			"/androidx.test.runner.AndroidJUnitRunner"
		install := "adb -s " + serial + " install -r -t " + test
		if at := slices.Index(ran, install); at < 0 || !slices.Contains(ran[at:], want) {
			t.Errorf("ran %q; want %q, then %q", ran, install, want)
		}
	}
}

// A run given a class runs that journey alone, and one given a class to leave out runs all the others; the runner is
// still told the app's package.
func TestAClassRunsAloneOrIsLeftOut(t *testing.T) {
	t.Parallel()
	const class = "computer.telephone.journeys.LinkJourney"
	for flag, extra := range map[string]string{"-class": "class", "-not-class": "notClass"} {
		code, ran := runJourneys(t, serial, passed, "-test", test, "-id", id, "-app", app, flag, class)
		want := "adb -s " + serial + " shell am instrument -w -r -e app " + app + " -e " + extra + " " + class + " " +
			id + "/androidx.test.runner.AndroidJUnitRunner"
		if code != 0 || !slices.Contains(ran, want) {
			t.Errorf("%s: exit %d, ran %q; want 0 and %q", flag, code, ran, want)
		}
	}
}

// A run given the replay account's keypad port hands it to the journeys, which ask the phone its number there.
func TestTheKeypadPortReachesTheJourneys(t *testing.T) {
	t.Parallel()
	code, ran := runJourneys(t, serial, passed, "-test", test, "-id", id, "-app", app, "-keypad-port", "8790")
	want := "adb -s " + serial + " shell am instrument -w -r -e app " + app + " -e keypadPort 8790 " + id +
		"/androidx.test.runner.AndroidJUnitRunner"
	if code != 0 || !slices.Contains(ran, want) {
		t.Errorf("exit %d, ran %q; want 0 and %q", code, ran, want)
	}
}

// A run is set up first, a device and both packages named, or it runs nothing.
func TestARunNotSetUpRunsNothing(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		serial string
		args   []string
	}{
		"no serial":   {"", []string{"-test", test, "-id", id, "-app", app}},
		"no -app":     {serial, []string{"-test", test, "-id", id}},
		"an argument": {serial, []string{"-test", test, "-id", id, "-app", app, "extra"}},
	} {
		if code, ran := runJourneys(t, c.serial, passed, c.args...); code != 2 || len(ran) != 0 {
			t.Errorf("%s: exit %d, ran %q; want 2 and nothing", name, code, ran)
		}
	}
}
