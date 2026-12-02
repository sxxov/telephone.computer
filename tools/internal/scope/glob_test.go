package scope_test

import (
	"regexp"
	"testing"

	"telephone.computer/tools/internal/scope"
)

// A glob matches a path name by name, * within one name and ** across any number, and holds what is under a match.
func TestGlobMatchesNameByNameAndWhatIsUnder(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		glob, file string
		want       bool
	}{
		{"server", "server/llm/llm.go", true},
		{"server", "server", true},
		{"server", "serverx/llm.go", false},
		{"server/llm", "server/llmx/a.go", false},
		{"*/harness", "core/harness/phone/phone.go", true},
		{"*/harness", "core/x/harness/a.go", false},
		{"**/gen", "core/x/gen/a.go", true},
		{"**/gen", "gen/a.go", true},
		{"core/**/a.go", "core/a.go", true},
		{"core/**/a.go", "core/x/y/a.go", true},
		{"core/**/a.go", "core/x/y/b.go", false},
		{"core/store/*_test.go", "core/store/outbox_test.go", true},
		{"core/store/*_test.go", "core/store/outbox.go", false},
	} {
		if got := scope.Glob(tc.glob).Match(tc.file); got != tc.want {
			t.Errorf("Glob(%q).Match(%q) = %v, want %v", tc.glob, tc.file, got, tc.want)
		}
	}
}

// As a regex, a glob finds the same paths inside an absolute one, as SwiftLint's included and excluded read it.
func TestGlobConvertsToARegexOfAbsolutePaths(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		glob, file string
		want       bool
	}{
		{"ios/Packages/Features", "/repo/ios/Packages/Features/Chat/Chat.swift", true},
		{"ios/Packages/Features", "/repo/ios/Packages/FeaturesX/Chat.swift", false},
		{"ios/Benchmark/TimelineBenchmark/StackTimeline.swift", "/r/ios/Benchmark/TimelineBenchmark/StackTimeline.swift", true},
		{"ios/Benchmark/TimelineBenchmark/StackTimeline.swift", "/r/ios/Benchmark/TimelineBenchmark/StackTimelineXswift", false},
		{"ios/**/Motion", "/r/ios/Packages/DesignSystem/Motion/Spring.swift", true},
		{"ios/*/Motion", "/r/ios/Packages/DesignSystem/Motion/Spring.swift", false},
	} {
		if got := regexp.MustCompile(scope.Glob(tc.glob).ConvertToRegex()).MatchString(tc.file); got != tc.want {
			t.Errorf("Glob(%q).ConvertToRegex() matches %q: %v, want %v", tc.glob, tc.file, got, tc.want)
		}
	}
}
