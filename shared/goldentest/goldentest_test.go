package goldentest

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"telephone.computer/shared/logtest"
)

// A golden that holds the output passes, and one that differs fails naming the first line that differs, each side's
// as it is, or says how to write a missing one. Under -update the output replaces the golden, or makes it, whole.
func TestCheckHoldsTheOutputToTheGoldenOrRewritesIt(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		golden  string // the golden's bytes before the check
		missing bool   // no golden before the check
		got     string // the test's output
		rewrite bool   // run as under -update
		fails   []string
		after   string // the golden's bytes after the check, when there is one
	}{
		"a golden that holds the output": {golden: "a\nb\n", got: "a\nb\n", after: "a\nb\n"},
		"a changed line": {golden: "a\nb\n", got: "a\nc\n", after: "a\nb\n",
			fails: []string{`line 2`, `as "b\n"`, `as "c\n"`}},
		"a line more": {golden: "a\n", got: "a\nb\n", after: "a\n", fails: []string{`line 2`, `as ""`, `as "b\n"`}},
		"a line ending less": {golden: "a\n", got: "a", after: "a\n",
			fails: []string{`line 1`, `as "a\n"`, `as "a";`}},
		"a missing golden":               {missing: true, got: "a\n", fails: []string{"no such file"}},
		"a golden -update rewrites":      {golden: "a\nb\n", got: "c\n", rewrite: true, after: "c\n"},
		"a missing golden -update makes": {missing: true, got: "c\n", rewrite: true, after: "c\n"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			file := filepath.Join(dir, "golden.txt")
			if !tc.missing {
				if err := os.WriteFile(file, []byte(tc.golden), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			checked := &logtest.T{TB: t}
			check(checked, file, []byte(tc.got), tc.rewrite)
			failed := checked.End()
			if len(failed) != min(len(tc.fails), 1) {
				t.Fatalf("failed with %q; want %d failures", failed, min(len(tc.fails), 1))
			}
			if len(tc.fails) > 0 {
				for _, phrase := range append(slices.Clip(tc.fails), "go test -run "+t.Name()+" -update") {
					if !strings.Contains(failed[0], phrase) {
						t.Errorf("failed with %q; want it to say %q", failed[0], phrase)
					}
				}
			}

			var files, want []string
			if tc.after != "" {
				want = []string{"golden.txt"}
			}
			entries, err := os.ReadDir(dir)
			for _, e := range entries {
				files = append(files, e.Name())
			}
			if err != nil || !slices.Equal(files, want) {
				t.Fatalf("the folder holds %q, %v; want %q", files, err, want)
			}
			if after, err := os.ReadFile(file); tc.after != "" && (err != nil || string(after) != tc.after) {
				t.Errorf("the golden is %q, %v; want %q", after, err, tc.after)
			}
		})
	}
}
