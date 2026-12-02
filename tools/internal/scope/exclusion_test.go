package scope_test

import (
	"regexp"
	"testing"

	"telephone.computer/tools/internal/scope"
)

// An exclude entry spares a finding that matches all it gives, and a Swift rule's source entry spares nothing here.
func TestExclusionSparesWhatMatchesAllItGives(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name          string
		x             scope.Exclusion
		file, message string
		want          bool
	}{
		{"by path", scope.Exclusion{Path: "core/bridge"}, "core/bridge/a.go", "m", true},
		{"another path", scope.Exclusion{Path: "core/bridge"}, "core/store/a.go", "m", false},
		{"by path-except", scope.Exclusion{PathExcept: []scope.Glob{"core"}}, "server/a.go", "m", true},
		{"inside path-except", scope.Exclusion{PathExcept: []scope.Glob{"core"}}, "core/a.go", "m", false},
		{"by text", scope.Exclusion{Text: scope.ExclusionText{Regexp: regexp.MustCompile("^a .* b$")}}, "core/a.go", "a word b", true},
		{"another text", scope.Exclusion{Text: scope.ExclusionText{Regexp: regexp.MustCompile("^a .* b$")}}, "core/a.go", "a word c", false},
		{"path and text", scope.Exclusion{Path: "core", Text: scope.ExclusionText{Regexp: regexp.MustCompile("b")}}, "server/a.go", "b", false},
		{"a source", scope.Exclusion{Source: "a"}, "core/a.go", "a", false},
	} {
		if got := tc.x.Spares(tc.file, tc.message); got != tc.want {
			t.Errorf("%s: Spares(%q, %q) = %v, want %v", tc.name, tc.file, tc.message, got, tc.want)
		}
	}
}
