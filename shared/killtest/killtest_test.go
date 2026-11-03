//go:build unix

package killtest

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"

	"telephone.computer/shared/logtest"
)

// Each case runs as a subtest, so its child is found by an anchored pattern of the parent's and the case's names.
func TestKilledReportsAnyEndButSIGKILLWithTheChildsOutput(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		child  func(t testing.TB, path string)
		wrote  string // what the child left in the file, which the parent reads after it died
		failed string // what the parent's report quotes from the child's output, or "" when the child died by SIGKILL
	}{
		"a child that returns dies by SIGKILL, and what it wrote stays": {
			child: func(t testing.TB, path string) {
				if err := os.WriteFile(path, []byte("written"), 0o600); err != nil {
					t.Fatal(err)
				}
			},
			wrote: "written",
		},
		"a child that stops the test ends without SIGKILL": {
			child:  func(t testing.TB, _ string) { t.Fatal("the child stops here") },
			failed: "the child stops here",
		},
		"a child that fails is not killed, and stops there": {
			child:  func(t testing.TB, _ string) { t.(*logtest.T).TB.Error("the child failed here") },
			failed: "the child failed here",
		},
		"a child killed by another signal is reported": {
			child: func(t testing.TB, _ string) {
				if err := syscall.Kill(syscall.Getpid(), syscall.SIGTERM); err != nil {
					t.Fatal(err)
				}
				select {}
			},
			failed: "signal: terminated",
		},
		"a name that needs quoting, such as a.b+c, finds its own child": {
			child: func(t testing.TB, path string) {
				if err := os.WriteFile(path, []byte("quoted"), 0o600); err != nil {
					t.Fatal(err)
				}
			},
			wrote: "quoted",
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path, parent := filepath.Join(t.TempDir(), "left"), &logtest.T{TB: t}
			Killed(parent, path, tc.child)
			t.Log("past Killed") // a child that stopped at Killed never logs this
			reports := parent.End()
			if tc.failed == "" {
				if len(reports) != 0 {
					t.Fatalf("reported %q; want nothing", reports)
				}
				if b, err := os.ReadFile(path); err != nil || string(b) != tc.wrote {
					t.Errorf("the child left %q (%v); want %q", b, err, tc.wrote)
				}
				return
			}
			if len(reports) != 1 || !strings.Contains(reports[0], "not by SIGKILL") ||
				!strings.Contains(reports[0], tc.failed) || strings.Contains(reports[0], "past Killed") {
				t.Errorf("reported %q; want one report of an end not by SIGKILL that quotes %q, from a child that "+
					"stopped at Killed", reports, tc.failed)
			}
		})
	}
}

// A second Killed in one test is reported and starts no child: that child would re-run the test from its start, die
// at the first Killed, and never reach its own.
func TestASecondDeathInOneTestIsReported(t *testing.T) {
	t.Parallel()
	dir, parent := t.TempDir(), &logtest.T{TB: t}
	Killed(parent, filepath.Join(dir, "first"), func(testing.TB, string) {})
	Killed(parent, filepath.Join(dir, "second"), func(t testing.TB, _ string) { t.Errorf("the second child ran") })
	if reports := parent.End(); len(reports) != 1 || !strings.Contains(reports[0], "dies once") {
		t.Errorf("reported %q; want one report that the test dies once", reports)
	}
}

// go test splits -test.run at each slash and matches each level of a test's name on its own, unanchored.
func TestThePatternMatchesEachLevelOfTheNameAlone(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]string{
		"TestX":                `^TestX$`,
		"TestX/sub":            `^TestX$/^sub$`,
		"TestX/a.b+c/with_(x)": `^TestX$/^a\.b\+c$/^with_\(x\)$`,
	} {
		if got := pattern(name); got != want {
			t.Errorf("pattern(%q) = %q; want %q", name, got, want)
		}
	}
}
