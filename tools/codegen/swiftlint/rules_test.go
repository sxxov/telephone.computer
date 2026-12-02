package swiftlint

import (
	"regexp"
	"slices"
	"strings"
	"testing"

	"telephone.computer/tools/internal/scope"
)

// A Swift rule's paths and exclude paths become SwiftLint's included and excluded regexes from ios/, where SwiftLint
// lints; a source entry is the name rules' to read; a path outside ios/, or an entry by text, is refused.
func TestPlaceRuleScopesARuleFromIOS(t *testing.T) {
	t.Parallel()
	var r Rule
	err := placeRule(&r, scope.Rule{
		Paths: []scope.Glob{"ios/Packages/Features"},
		Exclude: []scope.Exclusion{
			{Path: "ios/Packages/Features/Chats/Motion.swift", Why: "w"}, {Source: `body\b`, Why: "w"},
		},
	})
	if err != nil || !slices.Equal(r.Included, []string{`/Packages/Features(?:/|$)`}) ||
		!slices.Equal(r.Excluded, []string{`/Packages/Features/Chats/Motion\.swift(?:/|$)`}) {
		t.Errorf("placeRule = %+v, %v", r, err)
	}
	for _, tc := range []struct {
		declared scope.Rule
		want     string
	}{
		{scope.Rule{Paths: []scope.Glob{"android/app"}}, "not under ios/"},
		{scope.Rule{Exclude: []scope.Exclusion{{Path: "ios/App", Text: scope.ExclusionText{Regexp: regexp.MustCompile("m")}, Why: "w"}}}, "a path or a source alone"},
	} {
		if err := placeRule(&Rule{}, tc.declared); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("placeRule(%+v) = %v, want an error saying %q", tc.declared, err, tc.want)
		}
	}
}
