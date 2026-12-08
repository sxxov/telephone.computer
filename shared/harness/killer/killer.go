//go:build unix

// Package killer kills a test in a child process, as the operating system kills an app: with SIGKILL, so no
// deferred call, Close or flush runs. It is for a test that dies at a point it chooses, and then checks what the death
// left behind: a write that must survive kill -9, and the core's reconcile at start of a send the death interrupted.
// It starts nothing but the test binary itself, re-running only the calling test. No cleanup runs in the child either,
// so a t.TempDir it makes stays behind: a test makes its folders with MakeParentDir, which only the parent makes.
// A test whose code under test starts the binary itself, as the server's crash monitor does, re-runs itself through
// BuildChildArgs and ParseChild, as Crash does.
package killer

import (
	"errors"
	"flag"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

// marker is the first of the child's arguments after the flags, followed by its test's name and what its parent hands
// it.
const marker = "killer.child"

// BuildChildArgs returns the arguments that run the test named test again, alone, in its own test binary: a child,
// which ParseChild knows for that test, handed args.
func BuildChildArgs(test string, args ...string) []string {
	return append([]string{"-test.run=" + buildTestRunPattern(test), "--", marker, test}, args...)
}

// ParseChild returns what the parent handed this process, if it is the child BuildChildArgs runs the test named test
// as.
func ParseChild(test string) (args []string, ok bool) {
	if args := flag.Args(); len(args) >= 2 && args[0] == marker && args[1] == test {
		return args[2:], true
	}
	return nil, false
}

// MakeParentDir returns a folder of a test that dies (Crash): the parent's t.TempDir, which the parent's cleanup
// removes. The child, which runs the test from its start and is handed what it needs through Crash, gets "", so it
// makes none to leave behind.
func MakeParentDir(t testing.TB) string {
	t.Helper()
	if _, child := ParseChild(t.Name()); child {
		return ""
	}
	return t.TempDir()
}

// crashed holds each test that has called Crash until it ends: a second call's child would re-run the test from its
// start and stop at the first.
var crashed sync.Map

// Crash runs the calling test again in a child process, from its start, so anything the child must share with the
// parent, such as a path, travels in arg. In the child, Crash calls child with arg and then kills the process with
// SIGKILL; a child that failed is not killed, and its test stops there, failed. In the parent, Crash waits for the
// child and reports, with the child's output, unless the child died by SIGKILL; then it returns, and the test checks
// what the child left behind. A test dies once: a second death goes in a subtest of its own. Crash passes on the
// test's deadline, so it runs outside a synctest bubble, whose test has none to give.
func Crash(t testing.TB, arg string, child func(t testing.TB, arg string)) {
	t.Helper()
	if _, again := crashed.LoadOrStore(t, true); again {
		t.Errorf("killer: %s dies once; a second death goes in a subtest of its own", t.Name())
		return
	}
	t.Cleanup(func() { crashed.Delete(t) })
	if args, ok := ParseChild(t.Name()); ok && len(args) == 1 {
		child(t, args[0])
		if t.Failed() {
			t.FailNow()
		}
		if err := CrashNow(); err != nil {
			t.Fatalf("killer: %v", err)
		}
		return
	}
	args := BuildChildArgs(t.Name(), arg)
	if timed, ok := t.(interface{ Deadline() (time.Time, bool) }); ok {
		if deadline, ok := timed.Deadline(); ok && time.Until(deadline) > 0 {
			args = append([]string{"-test.timeout=" + time.Until(deadline).String()}, args...)
		}
	}
	out, err := exec.CommandContext(t.Context(), os.Args[0], args...).CombinedOutput()
	var exit *exec.ExitError
	if errors.As(err, &exit) && t.Context().Err() == nil {
		if status, ok := exit.Sys().(syscall.WaitStatus); ok && status.Signaled() && status.Signal() == syscall.SIGKILL {
			return
		}
	}
	t.Errorf("killer: the child ended with %v, not by SIGKILL; its output:\n%s", err, out)
}

// CrashNow sends SIGKILL to the child process at the point the test is exercising.
// A successful signal request can return before the process dies. Blocking here keeps the caller from
// finishing the work the test means to interrupt.
func CrashNow() error {
	if err := syscall.Kill(os.Getpid(), syscall.SIGKILL); err != nil {
		return err
	}
	select {}
}

// go test splits the pattern at each slash, so each level needs its own anchors.
func buildTestRunPattern(name string) string {
	levels := strings.Split(name, "/")
	for i, level := range levels {
		levels[i] = "^" + regexp.QuoteMeta(level) + "$"
	}
	return strings.Join(levels, "/")
}
