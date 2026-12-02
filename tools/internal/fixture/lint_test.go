package fixture_test

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/tools/internal/baselines"
	"telephone.computer/tools/internal/driver"
	"telephone.computer/tools/internal/fixture"
)

func TestLint(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name  string
		found []baselines.Finding
		want  []string
	}{
		{
			name: "every mark met",
			found: []baselines.Finding{
				{Pos: "a.txt:2:1", Message: "a bad thing"},
				{Pos: "sub/b.txt:1", Message: "here"},
			},
		},
		{
			name: "a finding no mark expects, and a mark no finding meets",
			found: []baselines.Finding{
				{Pos: "a.txt:1", Message: "a bad thing"},
				{Pos: "a.txt:2", Message: "a bad thing"},
			},
			want: []string{"a.txt:1: unexpected finding: a bad thing", "sub/b.txt:1: no finding matching `here`"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			fake := &sink.T{TB: t}
			var linted string
			configs := []string{filepath.Join("testdata", "lint.yml")}
			fixture.Lint(fake, filepath.Join("testdata", "lint"), driver.SlashMark, configs,
				func(dir string) ([]baselines.Finding, error) {
					linted = dir
					return tc.found, nil
				})
			if got := fake.End(); !slices.Equal(got, tc.want) {
				t.Errorf("Lint reported %q; want %q", got, tc.want)
			}
			for _, file := range []string{"lint.yml", "a.txt", filepath.Join("sub", "b.txt")} {
				if _, err := os.Stat(filepath.Join(linted, file)); err != nil {
					t.Errorf("the linted folder holds no %s: %v", file, err)
				}
			}
			if resolved, err := filepath.EvalSymlinks(linted); err != nil || resolved != linted {
				t.Errorf("the linted folder %s is not its real path %s (%v)", linted, resolved, err)
			}
		})
	}
}

// A config named from above the test's module fails the test before the linter runs, naming FindOutside: go test would
// leave the test cached after the config changed.
func TestLintRefusesAConfigOutsideTheModule(t *testing.T) {
	t.Parallel()
	fake := &sink.T{TB: t}
	config := filepath.Join("..", "..", "..", "lint.yml")
	ran := false
	fixture.Lint(fake, filepath.Join("testdata", "lint"), driver.SlashMark, []string{config},
		func(string) ([]baselines.Finding, error) {
			ran = true
			return nil, nil
		})
	want := config + " is outside the test's module, so go test would not rerun the test when it changed: name it by " +
		"fixture.FindOutside"
	if got := fake.End(); ran || !slices.Equal(got, []string{want}) {
		t.Errorf("Lint ran the linter: %t, and reported %q; want %q alone", ran, got, want)
	}
}
