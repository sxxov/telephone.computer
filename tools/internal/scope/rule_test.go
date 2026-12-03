package scope_test

import (
	"strings"
	"testing"

	"telephone.computer/tools/internal/scope"
)

// A kept name is kept in its file alone, matched by the path's end, as an analyzer sees the file by its absolute path.
func TestRuleKeepsAKeptNameInItsFileAlone(t *testing.T) {
	t.Parallel()
	rule := scope.Rule{Keep: []scope.Kept{{Name: "BotIntent", Path: "core/bridge/bridge.go", Why: "upstream's"}}}
	for _, tc := range []struct {
		name, file string
		want       bool
	}{
		{"BotIntent", "/repo/core/bridge/bridge.go", true},
		{"BotIntent", "core/bridge/bridge.go", true},
		{"BotIntent", "/repo/core/harness/bridge.go", false},
		{"BotIntent", "/repo/xcore/bridge/bridge.go", false},
		{"Other", "/repo/core/bridge/bridge.go", false},
	} {
		if got := rule.Keeps(tc.name, tc.file); got != tc.want {
			t.Errorf("Keeps(%q, %q) = %v, want %v", tc.name, tc.file, got, tc.want)
		}
	}
}

// A rule with no paths reaches every file; one with paths reaches what they match.
func TestRuleReachesItsPathsOrEverything(t *testing.T) {
	t.Parallel()
	if !(scope.Rule{}).Reaches("tools/x.go") {
		t.Error("a rule with no paths does not reach tools/x.go")
	}
	rule := scope.Rule{Paths: []scope.Glob{"core", "server"}}
	if !rule.Reaches("server/llm/llm.go") || rule.Reaches("tools/x.go") {
		t.Error("a rule of core and server reaches tools/x.go, or not server/llm/llm.go")
	}
}

// A rule's settings decode strictly, so a mistyped setting fails rather than leaving its field empty, and a setting
// that names a package of ours names one in the tree.
func TestRuleDecodesItsSettingsStrictly(t *testing.T) {
	t.Parallel()
	lint, err := scope.ParseLint([]byte(`version: "1"
analyzers:
  good:
    settings:
      door: server/authz
      mount: (*server/api.Mux).Mount
  mistyped:
    settings:
      dor: server/authz
  gone:
    settings:
      door: server/gone
`))
	if err != nil {
		t.Fatal(err)
	}
	type settings struct {
		Door  scope.Package  `yaml:"door"`
		Mount scope.Function `yaml:"mount"`
	}
	var good settings
	if err := lint.Analyzers["good"].DecodeSettings(&good); err != nil ||
		good.Door != scope.Root+"/server/authz" || good.Mount != "(*"+scope.Root+"/server/api.Mux).Mount" {
		t.Errorf("DecodeSettings = %+v, %v", good, err)
	}
	if err := lint.Analyzers["mistyped"].DecodeSettings(&settings{}); err == nil ||
		!strings.Contains(err.Error(), "field dor not found") {
		t.Errorf("a mistyped setting: %v", err)
	}
	if err := lint.Analyzers["gone"].DecodeSettings(&settings{}); err == nil ||
		!strings.Contains(err.Error(), "server/gone names no folder") {
		t.Errorf("a setting naming no folder: %v", err)
	}
}
