package driver_test

import (
	"maps"
	"regexp"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/driver"
)

// Each mark on a line is one: a line with two holds both, in order.
func TestReadMarks(t *testing.T) {
	marks, err := driver.ReadMarks("testdata/marks", ".txt", driver.HashMark)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string][]string{}
	for at, patterns := range marks {
		for _, pattern := range patterns {
			got[at] = append(got[at], pattern.String())
		}
	}
	want := map[string][]string{
		"a.txt:2":     {"bad thing"},
		"a.txt:4":     {"other.*thing"},
		"a.txt:5":     {"thing", "other thing"},
		"sub/b.txt:1": {"here"},
	}
	if !maps.EqualFunc(got, want, slices.Equal) {
		t.Errorf("marks %q; want %q", got, want)
	}
}

func TestReadMarksRejectsABadPattern(t *testing.T) {
	_, err := driver.ReadMarks("testdata/marks", ".txt", regexp.MustCompile(`(\*)`)) // a mark of "*", no expression
	if err == nil || !strings.Contains(err.Error(), "a.txt:4") {
		t.Fatalf("err = %v; want the line of a mark that is no regular expression", err)
	}
}

// Every mark met, each by a finding of its own: at a.txt:5, "the other thing" matches both marks and "a thing" only
// the first, so the pairing gives "the other thing" the second.
func TestCompare(t *testing.T) {
	marks, err := driver.ReadMarks("testdata/marks", ".txt", driver.HashMark)
	if err != nil {
		t.Fatal(err)
	}
	met := []baselines.Finding{
		{Pos: "a.txt:2:5", Message: "a bad thing"},
		{Pos: "a.txt:4", Message: "the other thing"},
		{Pos: "a.txt:5:1", Message: "the other thing"},
		{Pos: "a.txt:5:9", Message: "a thing"},
		{Pos: "sub/b.txt:1:1", Message: "right here"},
	}
	if got := marks.Compare(met); len(got) != 0 {
		t.Errorf("findings that meet every mark: %v", got)
	}
	if len(marks) != 4 || len(marks["a.txt:5"]) != 2 {
		t.Errorf("Compare changed the marks: %v", marks)
	}
}

// A finding at a line with no mark, one that matches no mark of its line, one more than its line's marks though it
// matches one, and a mark no finding met, are each reported once.
func TestCompareReportsEachFindingWithoutAMarkOfItsOwn(t *testing.T) {
	marks, err := driver.ReadMarks("testdata/marks", ".txt", driver.HashMark)
	if err != nil {
		t.Fatal(err)
	}
	unmet := []baselines.Finding{
		{Pos: "a.txt:1:1", Message: "a bad thing"},
		{Pos: "a.txt:2:5", Message: "a good thing"},
		{Pos: "a.txt:4", Message: "the other thing"},
		{Pos: "a.txt:4:9", Message: "another thing"},
		{Pos: "a.txt:5", Message: "a thing"},
		{Pos: "a.txt:5", Message: "a thing"},
	}
	want := []string{
		"a.txt:1:1: unexpected finding: a bad thing",
		"a.txt:2:5: \"a good thing\" does not match `bad thing`",
		"a.txt:4:9: unexpected finding: another thing",
		"a.txt:5: \"a thing\" does not match `other thing`",
		"sub/b.txt:1: no finding matching `here`",
	}
	if got := marks.Compare(unmet); !slices.Equal(got, want) {
		t.Errorf("Compare =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}
