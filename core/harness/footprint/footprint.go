// Package footprint measures the physical memory footprint a test's child process peaks at, the number iOS kills a
// notification extension on, which a Go test cannot read of itself: heap statistics leave out the runtime's stacks,
// SQLite's cache and the binary's pages. It stands in for the phone's process accounting, as macOS's /usr/bin/time -l
// reports it.
package footprint

import (
	"bytes"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"testing"
)

// peakPattern matches the line /usr/bin/time -l prints for the footprint.
var peakPattern = regexp.MustCompile(`(?m)^\s*(\d+)\s+peak memory footprint$`)

// Run re-runs the calling test binary, filtered to the one test child, under /usr/bin/time -l with args after it and
// GOMEMLIMIT set to limit ("off" for none), and returns the child's peak memory footprint in bytes. The child has no
// other environment: the runtime reads the limit at its start, before any test code runs. It skips the test where
// /usr/bin/time prints no footprint, which is anywhere but macOS.
func Run(t testing.TB, child, limit string, args ...string) uint64 {
	if runtime.GOOS != "darwin" {
		t.Skip("only macOS's /usr/bin/time -l prints the peak memory footprint iOS kills an extension on")
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	var stdout, stderr bytes.Buffer
	cmd := exec.CommandContext(t.Context(), "/usr/bin/time",
		append([]string{"-l", exe, "-test.run=^" + child + "$", "-test.timeout=2m"}, args...)...)
	cmd.Env = []string{"GOMEMLIMIT=" + limit}
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		t.Fatalf("the child failed: %v\n%s%s", err, stdout.String(), stderr.String())
	}
	found := peakPattern.FindSubmatch(stderr.Bytes())
	if found == nil {
		t.Fatalf("/usr/bin/time -l printed no peak memory footprint:\n%s", stderr.String())
	}
	peak, err := strconv.ParseUint(string(found[1]), 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	return peak
}

// ListHeapOwners returns the n functions that hold the most live heap in profile, a heap profile of the running test
// binary, as pprof lists them.
func ListHeapOwners(t testing.TB, profile string, n int) string {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	out, err := exec.CommandContext(t.Context(), "go", "tool", "pprof", "-top", "-nodecount="+strconv.Itoa(n),
		"-sample_index=inuse_space", exe, profile).CombinedOutput()
	if err != nil {
		t.Fatalf("listing the heap owners: %v\n%s", err, out)
	}
	return string(out)
}
