package scope_test

import (
	"fmt"
	"strings"
	"testing"

	"telephone.computer/tools/internal/scope"
)

// A rule whose settings are missing, or name a key its options lack, stops the process, so it never reads a zero
// value and passes everything by; one that has them reads them.
func TestReadSettingsFailsClosed(t *testing.T) {
	t.Parallel()
	type options struct {
		Limit int `yaml:"limit"`
	}
	read := func(rules map[string]scope.Rule) (got options, problem string) {
		defer func() {
			if r := recover(); r != nil {
				problem = fmt.Sprint(r)
			}
		}()
		return scope.ReadSettings[options](rules, "r"), ""
	}
	parse := func(yaml string) map[string]scope.Rule {
		lint, err := scope.ParseLint([]byte("version: \"1\"\nanalyzers:\n" + yaml))
		if err != nil {
			t.Fatal(err)
		}
		return lint.Analyzers
	}
	for name, tc := range map[string]struct {
		rules map[string]scope.Rule
		want  string
	}{
		"no rule":         {nil, "r's settings: missing"},
		"no settings":     {parse("  r:\n    paths: [tools]\n"), "r's settings: missing"},
		"an unknown key":  {parse("  r:\n    settings: {limit: 2, other: 1}\n"), "other"},
		"settings it has": {parse("  r:\n    settings: {limit: 2}\n"), ""},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, problem := read(tc.rules)
			if tc.want == "" && (problem != "" || got.Limit != 2) || !strings.Contains(problem, tc.want) {
				t.Errorf("read %+v, panicking %q; want a panic holding %q", got, problem, tc.want)
			}
		})
	}
}
