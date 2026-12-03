package swiftlint

import (
	"slices"
	"testing"

	"gopkg.in/yaml.v3"
)

func listRules(t *testing.T) []Rule {
	t.Helper()
	rules, err := ListRules()
	if err != nil {
		t.Fatal(err)
	}
	return rules
}

// readConfig parses a configuration as SwiftLint's custom_rules, keeping their order.
func readConfig(t *testing.T, config []byte) []Rule {
	t.Helper()
	var doc struct {
		Custom yaml.Node `yaml:"custom_rules"`
	}
	if err := yaml.Unmarshal(config, &doc); err != nil {
		t.Fatalf("the configuration is no YAML: %v\n%s", err, config)
	}
	var rules []Rule
	for i := 0; i+1 < len(doc.Custom.Content); i += 2 {
		var fields struct {
			Name               string   `yaml:"name"`
			Included           []string `yaml:"included"`
			Excluded           []string `yaml:"excluded"`
			Regex              string   `yaml:"regex"`
			MatchKinds         []string `yaml:"match_kinds"`
			ExcludedMatchKinds []string `yaml:"excluded_match_kinds"`
			Message            string   `yaml:"message"`
			Severity           string   `yaml:"severity"`
		}
		if err := doc.Custom.Content[i+1].Decode(&fields); err != nil {
			t.Fatal(err)
		}
		if fields.Severity != "error" {
			t.Errorf("%s has severity %q, not error", doc.Custom.Content[i].Value, fields.Severity)
		}
		rules = append(rules, Rule{
			ID: doc.Custom.Content[i].Value, Name: fields.Name, Included: fields.Included, Excluded: fields.Excluded,
			Regex: fields.Regex, MatchKinds: fields.MatchKinds, ExcludedMatchKinds: fields.ExcludedMatchKinds,
			Message: fields.Message,
		})
	}
	return rules
}

// The configuration holds each rule as SwiftLint reads it: its regex byte for byte, whatever quotes, backslashes,
// backticks or hashes it holds, and its paths, kinds and message, in order.
func TestTheConfigurationReadsBackAsTheRules(t *testing.T) {
	t.Parallel()
	rules := append(listRules(t), Rule{
		ID: "hard_to_quote", Name: "Hard: to quote", Included: []string{`/a b\.swift`},
		Regex: `# not a comment: "\\" '` + tickFragment + `' |- > \n\t` + "  ", MatchKinds: []string{"string"},
		Message: "'quoted' #2: \"x\"",
	})
	config, err := BuildConfig(rules)
	if err != nil {
		t.Fatal(err)
	}
	got := readConfig(t, config)
	if len(got) != len(rules) {
		t.Fatalf("%d rules read back, want %d:\n%s", len(got), len(rules), config)
	}
	for i, want := range rules {
		if g := got[i]; g.ID != want.ID || g.Name != want.Name || g.Regex != want.Regex || g.Message != want.Message ||
			!slices.Equal(g.Included, want.Included) || !slices.Equal(g.Excluded, want.Excluded) ||
			!slices.Equal(g.MatchKinds, want.MatchKinds) || !slices.Equal(g.ExcludedMatchKinds, want.ExcludedMatchKinds) {
			t.Errorf("rule %d reads back as\n%#v\nwant\n%#v", i, g, want)
		}
	}
}

// Every rule has an id, a name, a regex and a message, and no two share an id: SwiftLint would keep only the last.
func TestEveryRuleIsComplete(t *testing.T) {
	t.Parallel()
	seen := map[string]bool{}
	for _, rule := range listRules(t) {
		if rule.ID == "" || rule.Name == "" || rule.Regex == "" || rule.Message == "" {
			t.Errorf("incomplete rule %#v", rule)
		}
		if seen[rule.ID] {
			t.Errorf("two rules are %s", rule.ID)
		}
		seen[rule.ID] = true
	}
}
