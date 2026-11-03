package main

import (
	"strings"
	"testing"
)

const baseline = "tools/baselines/analyzers.txt"

func TestShrinkOnly(t *testing.T) {
	cases := []struct {
		name, before, after, wantErr string
	}{
		{"unchanged", "rules: a\n2 a x.go#F\n", "rules: a\n2 a x.go#F\n", ""},
		{"an entry shrinks", "rules: a\n2 a x.go#F\n", "rules: a\n1 a x.go#F\n", ""},
		{"an entry goes", "rules: a\n2 a x.go#F\n", "rules: a\n", ""},
		{"a rule lands with its entries", "rules: a\n", "rules: a b\n3 b y.go#G\n", ""},
		{"an entry grows", "rules: a\n2 a x.go#F\n", "rules: a\n3 a x.go#F\n", "3 a x.go#F"},
		{"an entry arrives for an old rule", "rules: a\n", "rules: a\n1 a y.go#G\n", "1 a y.go#G"},
		{"a malformed baseline", "rules: a\n", "rules: a\nnot an entry\n", "analyzers.txt"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := repo(t)
			commit(t, dir, baseline, c.before)
			branch(t, dir, "next", baseline, c.after)
			run(t, dir, "switch", "--quiet", "next")
			err := ShrinkOnly("main")(dir)
			switch {
			case c.wantErr == "" && err != nil:
				t.Fatalf("ShrinkOnly = %v; want nil", err)
			case c.wantErr != "" && (err == nil || !strings.Contains(err.Error(), c.wantErr)):
				t.Fatalf("ShrinkOnly = %v; want an error naming %q", err, c.wantErr)
			}
		})
	}
}

func TestShrinkOnlyTakesANewBaselineWhole(t *testing.T) {
	dir := repo(t)
	branch(t, dir, "next", baseline, "rules: a\n4 a x.go#F\n")
	run(t, dir, "switch", "--quiet", "next")
	if err := ShrinkOnly("main")(dir); err != nil {
		t.Fatalf("ShrinkOnly = %v; want a new baseline accepted with its rules", err)
	}
}

// The check compares with the commit the tree was built on, even after main moves on during the gate.
func TestShrinkOnlyComparesWithTheFork(t *testing.T) {
	dir := repo(t)
	commit(t, dir, baseline, "rules: a\n2 a x.go#F\n")
	branch(t, dir, "next", baseline, "rules: a\n2 a x.go#F\n1 a y.go#G\n")
	commit(t, dir, "other.txt", "meanwhile\n")
	commit(t, dir, baseline, "rules: a\n2 a x.go#F\n1 a y.go#G\n") // main gains the same entry meanwhile
	run(t, dir, "switch", "--quiet", "next")
	if err := ShrinkOnly("main")(dir); err == nil {
		t.Fatal("ShrinkOnly = nil; want the entry next added since its fork")
	}
}
