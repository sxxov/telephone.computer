package layout

import (
	"fmt"
	"path"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"telephone.computer/tools/internal/findings"
	"telephone.computer/tools/internal/scope"
)

// testKinds are the words a test of one subject may add to its subject's stem: outbox_kill_test.go is a kill test
// of outbox.go.
var testKinds = []string{"kill", "bench", "race"}

// isBesideCode reports a test that sits beside the code it tests, outside the flows (scope.Flows).
func isBesideCode(f goFile) bool {
	return f.isTest() && !slices.ContainsFunc(scope.Flows, func(flows string) bool {
		return scope.IsWithin(path.Dir(f.path), scope.ShortenPath(flows))
	})
}

// listSubjects returns the stems a test file's stem may name its subject by: itself, and itself less one of testKinds.
func listSubjects(stem string) []string {
	subjects := []string{stem}
	for _, kind := range testKinds {
		if subject, ok := strings.CutSuffix(stem, "_"+kind); ok {
			subjects = append(subjects, subject)
		}
	}
	return subjects
}

// findStrayTests returns each test beside code that names no code file of its folder by that file's stem, alone or
// with one of testKinds: a test of anything else, such as a flow across packages, has its home in a flows tree.
func findStrayTests(files []goFile) []findings.Finding {
	code := map[string]bool{}
	for _, f := range files {
		if !f.isTest() {
			code[f.path] = true
		}
	}
	var found []findings.Finding
	for _, f := range files {
		if !isBesideCode(f) {
			continue
		}
		dir, stem := path.Dir(f.path), strings.TrimSuffix(path.Base(f.path), "_test.go")
		if slices.ContainsFunc(listSubjects(stem), func(subject string) bool { return code[dir+"/"+subject+".go"] }) {
			continue
		}
		found = append(found, findings.Finding{
			Rule: "testsubject",
			Pos:  f.path,
			Message: fmt.Sprintf("%s.go is no file of %s: name a test for the one file it tests, or move it to its "+
				"flow's folder under core/flows or server/flows", stem, dir),
		})
	}
	return found
}

func TestTestsBesideCodeNameTheirFile(t *testing.T) {
	failOnFindings(t, findStrayTests(readRepository(t)))
}

func TestATestBesideCodeFailsWhenItNamesNoFile(t *testing.T) {
	stray := func(file string) []string {
		stem := strings.TrimSuffix(path.Base(file), "_test.go")
		return []string{"testsubject @ " + file + ": " + stem + ".go is no file of " + path.Dir(file)}
	}
	for name, c := range map[string]struct {
		file string
		want []string
	}{
		"a unit test":                    {"core/store/outbox_test.go", nil},
		"a kill test":                    {"core/store/outbox_kill_test.go", nil},
		"a bench test":                   {"core/store/outbox_bench_test.go", nil},
		"a race test":                    {"core/store/outbox_race_test.go", nil},
		"a test of a file named a kind":  {"core/store/queue_kill_test.go", nil},
		"a file the go command ignores":  {"core/store/_scratch_test.go", nil},
		"a flow":                         {"core/flows/sending/sending_test.go", nil},
		"a stand-in's own test":          {"core/harness/phone/phone_test.go", nil},
		"a behaviour beside code":        {"core/store/sending_test.go", stray("core/store/sending_test.go")},
		"a stem of a word inside a file": {"core/store/box_test.go", stray("core/store/box_test.go")},
		"an export of internals":         {"core/store/export_test.go", stray("core/store/export_test.go")},
		"two kinds":                      {"core/store/outbox_race_kill_test.go", stray("core/store/outbox_race_kill_test.go")},
	} {
		t.Run(name, func(t *testing.T) {
			fsys := fstest.MapFS{
				"core/store/outbox.go":        makeGoFile("store", ""),
				"core/store/queue_kill.go":    makeGoFile("store", ""),
				"core/harness/phone/phone.go": makeGoFile("phone", ""),
				c.file:                        makeGoFile(path.Base(path.Dir(c.file)), ""),
			}
			got := formatFindings(findStrayTests(readFixture(t, fsys)))
			if !slices.Equal(got, c.want) {
				t.Errorf("got %q, want %q", got, c.want)
			}
		})
	}
}
