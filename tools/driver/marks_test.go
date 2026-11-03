package driver_test

import (
	"regexp"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/baselines"
	"telephone.computer/tools/driver"
)

var hashWant = regexp.MustCompile(`# want "([^"]*)"`)

func TestReadMarks(t *testing.T) {
	marks, err := driver.ReadMarks("testdata/marks", ".txt", hashWant)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for at, pattern := range marks {
		got[at] = pattern.String()
	}
	want := map[string]string{"a.txt:2": "bad thing", "a.txt:4": "other.*thing", "sub/b.txt:1": "here"}
	if len(got) != len(want) {
		t.Fatalf("marks %v; want %v", got, want)
	}
	for at, pattern := range want {
		if got[at] != pattern {
			t.Errorf("mark at %s is %q; want %q", at, got[at], pattern)
		}
	}
}

func TestReadMarksRejectsABadPattern(t *testing.T) {
	_, err := driver.ReadMarks("testdata/marks", ".txt", regexp.MustCompile(`(\*)`)) // a mark of "*", no expression
	if err == nil || !strings.Contains(err.Error(), "a.txt:4") {
		t.Fatalf("err = %v; want the line of a mark that is no regular expression", err)
	}
}

func TestCompare(t *testing.T) {
	marks, err := driver.ReadMarks("testdata/marks", ".txt", hashWant)
	if err != nil {
		t.Fatal(err)
	}
	met := []baselines.Finding{
		{Pos: "a.txt:2:5", Message: "a bad thing"},
		{Pos: "a.txt:4", Message: "the other thing"},
		{Pos: "sub/b.txt:1:1", Message: "right here"},
	}
	if got := marks.Compare(met); len(got) != 0 {
		t.Errorf("findings that meet every mark: %v", got)
	}
	unmet := []baselines.Finding{
		{Pos: "a.txt:1:1", Message: "a bad thing"},
		{Pos: "a.txt:2:5", Message: "a good thing"},
		{Pos: "a.txt:4", Message: "the other thing"},
	}
	want := []string{
		"a.txt:1:1: unexpected finding: a bad thing",
		"a.txt:2:5: \"a good thing\" does not match `bad thing`",
		"sub/b.txt:1: no finding matching `here`",
	}
	if got := marks.Compare(unmet); !slices.Equal(got, want) {
		t.Errorf("Compare = %q; want %q", got, want)
	}
	if len(marks) != 3 {
		t.Errorf("Compare changed the marks: %v", marks)
	}
}
