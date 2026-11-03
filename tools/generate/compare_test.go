package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestCompare(t *testing.T) {
	cases := []struct {
		name  string
		tree  map[string]string
		fresh map[string]string
		have  []string
		want  []string
	}{
		{
			name:  "identical output is no drift",
			tree:  map[string]string{"shared/gen/a.pb.go": "a"},
			fresh: map[string]string{"shared/gen/a.pb.go": "a"},
			have:  []string{"shared/gen/a.pb.go"},
		},
		{
			name:  "an edited generated file differs",
			tree:  map[string]string{"shared/gen/a.pb.go": "edited"},
			fresh: map[string]string{"shared/gen/a.pb.go": "a"},
			have:  []string{"shared/gen/a.pb.go"},
			want:  []string{"differs: shared/gen/a.pb.go"},
		},
		{
			name:  "output never generated into the tree is missing",
			fresh: map[string]string{"shared/gen/a.pb.go": "a"},
			want:  []string{"missing: shared/gen/a.pb.go"},
		},
		{
			name:  "a file no generator writes is stale",
			tree:  map[string]string{"shared/gen/a.pb.go": "a", "shared/gen/old.pb.go": "old"},
			fresh: map[string]string{"shared/gen/a.pb.go": "a"},
			have:  []string{"shared/gen/a.pb.go", "shared/gen/old.pb.go"},
			want:  []string{"stale: shared/gen/old.pb.go"},
		},
		{
			name:  "a tracked file already deleted from the tree is not stale",
			tree:  map[string]string{"shared/gen/a.pb.go": "a"},
			fresh: map[string]string{"shared/gen/a.pb.go": "a"},
			have:  []string{"shared/gen/a.pb.go", "shared/gen/deleted.pb.go"},
		},
		{
			name:  "output outside a gen directory breaks the rule",
			tree:  map[string]string{"shared/a.pb.go": "a"},
			fresh: map[string]string{"shared/a.pb.go": "a", "core/gen/b.go": "b"},
			want:  []string{"missing: core/gen/b.go", "outside gen/: shared/a.pb.go"},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			tree, fresh := write(t, c.tree), write(t, c.fresh)
			got, err := compare(tree, fresh, c.have)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, c.want) {
				t.Errorf("compare() = %q, want %q", got, c.want)
			}
		})
	}
}

func TestInGen(t *testing.T) {
	for rel, want := range map[string]bool{
		"shared/gen/api/v1/state.pb.go": true,
		"gen/a.go":                      true,
		"shared/generated/a.go":         false,
		"shared/gen.go":                 false,
	} {
		if got := inGen(rel); got != want {
			t.Errorf("inGen(%q) = %v, want %v", rel, got, want)
		}
	}
}

func write(t *testing.T, files map[string]string) string {
	t.Helper()
	dir := t.TempDir()
	for rel, body := range files {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}
