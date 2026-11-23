package swiftlint

import (
	"strings"
	"testing"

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
	for text, want := range map[string]string{
		"chatOf ios/App/Chat.swift\n":    "cannot pin a name to its file",
		"chatOf core/bridge/ids.go\n":    "",
		"# none\nBotIntent a/b.go\n":     "",
		"rowOf ios/App/Rows.swift # x\n": "cannot pin a name to its file",
	} {
		kept, err := lint.ParseKept(text)
		if err != nil {
			t.Fatal(err)
		}
		_, err = buildNameRules(lexicon, kept)
		if want == "" && err != nil || want != "" && (err == nil || !strings.Contains(err.Error(), want)) {
			t.Errorf("buildNameRules(%q) = %v, want an error saying %q", text, err, want)
		}
	}
}
