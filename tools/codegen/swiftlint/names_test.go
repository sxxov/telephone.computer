package swiftlint

import (
	"strings"
	"testing"

	"telephone.computer/tools/internal/scope"
	"telephone.computer/tools/lint"
)

// A kept name pinned to a Swift file is refused, not kept everywhere, since a regex cannot pin a name to its file; a
// kept name in Go is the Go rule's alone.
func TestBuildNameRulesRefusesAKeptSwiftName(t *testing.T) {
	t.Parallel()
	lexicon, err := lint.ParseLexicon(lint.LexiconText)
	if err != nil {
		t.Fatal(err)
	}
	for file, want := range map[string]string{
		"ios/App/Chat.swift":  "cannot pin a name to its file",
		"core/bridge/ids.go":  "",
		"ios/App/Rows.swift":  "cannot pin a name to its file",
		"android/app/Chat.kt": "",
	} {
		_, err = buildNameRules(lexicon, []scope.Kept{{Name: "chatOf", Path: file, Why: "the owner's"}})
		if want == "" && err != nil || want != "" && (err == nil || !strings.Contains(err.Error(), want)) {
			t.Errorf("buildNameRules(chatOf in %s) = %v, want an error saying %q", file, err, want)
		}
	}
}
