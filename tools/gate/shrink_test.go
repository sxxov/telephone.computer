package main

import (
	"strings"
	"testing"
)

const baseline = "tools/baselines/analyzers.txt"

func TestShrinkOnly(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name, before, after, wantErr string
	}{
		{"unchanged", "rules: a\n2 a x.go#F\n", "rules: a\n2 a x.go#F\n", ""},
		{"an entry shrinks", "rules: a\n2 a x.go#F\n", "rules: a\n1 a x.go#F\n", ""},
		{"an entry goes", "rules: a\n2 a x.go#F\n", "rules: a\n", ""},
		{"a new rule arrives with entries", "rules: a\n", "rules: a b\n3 b y.go#G\n", "3 b y.go#G"},
		{"an entry grows", "rules: a\n2 a x.go#F\n", "rules: a\n3 a x.go#F\n", "3 a x.go#F"},
		{"an entry arrives for an old rule", "rules: a\n", "rules: a\n1 a y.go#G\n", "1 a y.go#G"},
		{"a malformed baseline", "rules: a\n", "rules: a\nnot an entry\n", "analyzers.txt"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			r := makeRepo(t)
			commit(r, baseline, c.before)
			addBranch(r, "next", baseline, c.after)
			r.RunGit("switch", "--quiet", "next")
			err := ShrinkOnly("main")(r.Dir)
			switch {
			case c.wantErr == "" && err != nil:
				t.Fatalf("ShrinkOnly = %v; want nil", err)
			case c.wantErr != "" && (err == nil || !strings.Contains(err.Error(), c.wantErr)):
				t.Fatalf("ShrinkOnly = %v; want an error naming %q", err, c.wantErr)
			}
		})
	}
}

func TestShrinkOnlyRefusesANewBaseline(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	addBranch(r, "next", baseline, "rules: a\n4 a x.go#F\n")
	r.RunGit("switch", "--quiet", "next")
	if err := ShrinkOnly("main")(r.Dir); err == nil || !strings.Contains(err.Error(), "4 a x.go#F") {
		t.Fatalf("ShrinkOnly = %v; want the new baseline's entry refused", err)
	}
}

// The check compares with the commit the tree was built on, even after main moves on during the gate.
func TestShrinkOnlyComparesWithTheFork(t *testing.T) {
	t.Parallel()
	r := makeRepo(t)
	commit(r, baseline, "rules: a\n2 a x.go#F\n")
	addBranch(r, "next", baseline, "rules: a\n2 a x.go#F\n1 a y.go#G\n")
	commit(r, "other.txt", "meanwhile\n")
	commit(r, baseline, "rules: a\n2 a x.go#F\n1 a y.go#G\n") // main gains the same entry meanwhile
	r.RunGit("switch", "--quiet", "next")
	if err := ShrinkOnly("main")(r.Dir); err == nil {
		t.Fatal("ShrinkOnly = nil; want the entry next added since its fork")
	}
}
