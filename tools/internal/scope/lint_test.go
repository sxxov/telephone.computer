package scope_test

import (
	"strings"
	"testing"

	"telephone.computer/tools/internal/scope"
)

// The file is read strictly: a key it doesn't know, another version, or an exception without its why fails, so a
// mistyped scope can never pass everything by.
func TestParseLintRefusesWhatItDoesNotKnow(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct{ text, want string }{
		"another version":  {"version: \"2\"\n", `version "2"`},
		"an unknown key":   {"version: \"1\"\nlinters: {}\n", "field linters not found"},
		"a rule's key":     {"version: \"1\"\nanalyzers:\n  x:\n    path: [core]\n", "field path not found"},
		"no why":           {"version: \"1\"\nanalyzers:\n  x:\n    exclude:\n      - path: core\n", "has no why"},
		"spares all":       {"version: \"1\"\nanalyzers:\n  x:\n    exclude:\n      - why: w\n", "spares everything"},
		"a Go source":      {"version: \"1\"\nanalyzers:\n  x:\n    exclude:\n      - source: a\n        why: w\n", "only a Swift rule"},
		"an empty text":    {"version: \"1\"\nanalyzers:\n  x:\n    exclude:\n      - text: \"\"\n        why: w\n", "an empty text"},
		"a bad regex":      {"version: \"1\"\naudit:\n  x:\n    exclude:\n      - text: \"(\"\n        why: w\n", "missing closing )"},
		"a bad glob":       {"version: \"1\"\nlayout:\n  x:\n    paths: [\"core/\"]\n", "no name of a path"},
		"a keep, no why":   {"version: \"1\"\nanalyzers:\n  x:\n    keep:\n      - {name: N, path: a.go}\n", "give a name"},
		"a climbing glob":  {"version: \"1\"\nlayout:\n  x:\n    paths: [\"../core\"]\n", "no name of a path"},
		"a Swift's source": {"version: \"1\"\nswiftlint:\n  x:\n    exclude:\n      - source: \"(\"\n        why: w\n", "missing closing )"},
	} {
		_, err := scope.ParseLint([]byte(tc.text))
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: ParseLint = %v; want an error with %q", name, err, tc.want)
		}
	}
	if _, err := scope.ParseLint([]byte("version: \"1\"\nswiftlint:\n  x:\n    exclude:\n      - source: a\n        why: w\n")); err != nil {
		t.Errorf("a Swift rule's source: %v", err)
	}
}

// Every path the file names is in the tree: a place's folder, file or function's package, a rule's glob, and a kept
// name's file, so a move or a rename cannot leave a rule reading nothing.
func TestCheckTreeReportsAPathThatNamesNothing(t *testing.T) {
	t.Parallel()
	lint, err := scope.ParseLint([]byte(`version: "1"
places:
  good: [server/llm, server/llm.encode, (*server/llm.Gateway).post, mise.lock]
  gone: [server/gone, server/gone.encode, mise.lok]
analyzers:
  x:
    paths: [server, "*/llm", core/gone]
    exclude:
      - path: server/llm/llm.go
        why: w
      - path-except: [server/away]
        why: w
    keep:
      - {name: N, path: server/llm/llm.go, why: w}
      - {name: M, path: server/llm/gone.go, why: w}
accessibility:
  textClipped:
    keep:
      - {name: QuoteBoard, path: "ios/Quote.swift#QuoteBoard", why: w}
`))
	if err != nil {
		t.Fatal(err)
	}
	err = lint.CheckTree([]string{"mise.lock", "server/llm/llm.go", "ios/Quote.swift"})
	if err == nil {
		t.Fatal("CheckTree passed paths that name nothing")
	}
	got := err.Error()
	for _, want := range []string{
		"places.gone: server/gone names nothing", "places.gone: server/gone.encode names nothing",
		"places.gone: mise.lok names nothing", "analyzers.x: core/gone matches nothing",
		"analyzers.x: server/away matches nothing", "keeps M in server/llm/gone.go",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("CheckTree = %v; want %q", got, want)
		}
	}
	if strings.Contains(got, "places.good") || strings.Contains(got, "QuoteBoard") || strings.Count(got, "\n") != 5 {
		t.Errorf("CheckTree = %v; want the six paths that name nothing alone", got)
	}
}

// A rule the file names must be one its runner runs.
func TestCheckRulesReportsARuleItsRunnerDoesNotRun(t *testing.T) {
	t.Parallel()
	lint, err := scope.ParseLint([]byte("version: \"1\"\naudit:\n  helpers: {}\n  helper: {}\n"))
	if err != nil {
		t.Fatal(err)
	}
	if err := lint.CheckRules("audit", []string{"helpers", "reimpl"}); err == nil ||
		!strings.Contains(err.Error(), "audit.helper is no rule") || strings.Contains(err.Error(), "helpers") {
		t.Errorf("CheckRules = %v; want audit.helper alone", err)
	}
}
