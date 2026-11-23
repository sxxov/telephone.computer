package verbs

import (
	"strings"
	"testing"

	"telephone.computer/tools/lint"
)

func TestClassifyTellsEachSense(t *testing.T) {
	t.Parallel()
	l, err := parseLexicon("[verbs]\nmatch\napply\nuse\n[vague]\nget\n[predicates]\nis\n")
	if err != nil {
		t.Fatal(err)
	}
	for word, want := range map[string]sense{
		"match": acting, "use": acting,
		"is": asking, "matches": asking, "applies": asking, "uses": asking,
		"get": vague, "gets": unlisted, "chat": unlisted, "matched": unlisted,
	} {
		if got := l.classify(word); got != want {
			t.Errorf("classify(%q) = %d, want %d", word, got, want)
		}
	}
}

func TestParseLexiconRefusesAMalformedList(t *testing.T) {
	t.Parallel()
	for text, want := range map[string]string{
		"use\n[verbs]\n":             "comes before any [section]",
		"[verbs]\nUse\n":             "is not one lower-case word",
		"[verbs]\nset up\n":          "is not one lower-case word",
		"[verbs]\nuse\n[vague]\nuse": "is listed twice",
	} {
		if _, err := parseLexicon(text); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("parseLexicon(%q) = %v, want an error saying %q", text, err, want)
		}
	}
}

// The lexicon the rule runs on parses, holds the banned verbs as vague, and the questions as predicates.
func TestTheLexiconParses(t *testing.T) {
	t.Parallel()
	l, err := parseLexicon(lint.Lexicon)
	if err != nil {
		t.Fatal(err)
	}
	for _, word := range []string{"get", "handle", "process", "perform", "execute", "do", "manage"} {
		if l.classify(word) != vague {
			t.Errorf("%q is not vague in verbs.txt", word)
		}
	}
	for _, word := range []string{"is", "has", "can", "should"} {
		if l.classify(word) != asking {
			t.Errorf("%q is not a predicate in verbs.txt", word)
		}
	}
}
