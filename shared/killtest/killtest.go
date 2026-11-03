//go:build unix

// Package killtest kills a test in a child process, as the operating system kills an app: with SIGKILL, so no
// deferred call, Close or flush runs. It is for a test that dies at a point it chooses, and then checks what the death
// left behind: a write that must survive kill -9, and the core's reconcile at start of a send the death interrupted.
// It starts nothing but the test binary itself, re-running only the calling test. No cleanup runs in the child either,
// so a t.TempDir it makes stays behind: two empty levels a run, as the child writes under the parent's, through arg.
package killtest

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

// marker is the first of the child's arguments after the flags, followed by its test's name and the arg.
const marker = "killtest.child"

// killed holds each test that has called Killed until it ends: a second call's child would re-run the test from its
// start and stop at the first.
var killed sync.Map

// Killed runs the calling test again in a child process, from its start, so anything the child must share with the
// parent, such as a path, travels in arg. In the child, Killed calls child with arg and then kills the process with
// SIGKILL; a child that failed is not killed, and its test stops there, failed. In the parent, Killed waits for the
// child and reports, with the child's output, unless the child died by SIGKILL; then it returns, and the test checks
// what the child left behind. A test dies once: a second death goes in a subtest of its own. Killed passes on the
// test's deadline, so it runs outside a synctest bubble, whose test has none to give.
func Killed(t testing.TB, arg string, child func(t testing.TB, arg string)) {
	t.Helper()
	if _, again := killed.LoadOrStore(t, true); again {
		t.Errorf("killtest: %s dies once; a second death goes in a subtest of its own", t.Name())
		return
	}
	t.Cleanup(func() { killed.Delete(t) })
	if args := flag.Args(); len(args) == 3 && args[0] == marker && args[1] == t.Name() {
		child(t, args[2])
		if t.Failed() {
			t.FailNow()
		}
		if err := syscall.Kill(os.Getpid(), syscall.SIGKILL); err != nil {
			t.Fatalf("killtest: %v", err)
		}
		select {} // SIGKILL ends the process before this returns
	}
	flags := []string{"-test.run=" + pattern(t.Name())}
	if timed, ok := t.(interface{ Deadline() (time.Time, bool) }); ok {
		if deadline, ok := timed.Deadline(); ok && time.Until(deadline) > 0 {
			flags = append(flags, "-test.timeout="+time.Until(deadline).String())
		}
	}
	out, err := exec.CommandContext(t.Context(), os.Args[0], append(flags, "--", marker, t.Name(), arg)...).
		CombinedOutput()
	var exit *exec.ExitError
	if errors.As(err, &exit) && t.Context().Err() == nil {
		if status, ok := exit.Sys().(syscall.WaitStatus); ok && status.Signaled() && status.Signal() == syscall.SIGKILL {
			return
		}
	}
	t.Errorf("killtest: the child ended with %v, not by SIGKILL; its output:\n%s", err, out)
}

// pattern is the -test.run pattern that matches the test named name alone, each level of a subtest anchored and
// quoted: go test splits the pattern at each slash, as it splits a subtest's name.
func pattern(name string) string {
	levels := strings.Split(name, "/")
	for i, level := range levels {
		levels[i] = "^" + regexp.QuoteMeta(level) + "$"
	}
	return strings.Join(levels, "/")
}
