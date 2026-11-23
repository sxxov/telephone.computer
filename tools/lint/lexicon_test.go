package lint

import (
	"slices"
	"strings"
	"testing"
)

func TestClassifyTellsEachSense(t *testing.T) {
	t.Parallel()
	l, err := ParseLexicon("[verbs]\nmatch\napply\nuse\ngo\nplay\n[vague]\nget\n[predicates]\nis\n")
	if err != nil {
		t.Fatal(err)
	}
	for word, want := range map[string]LexiconSense{
		"match": Acting, "use": Acting,
		"is": Asking, "matches": Asking, "applies": Asking, "uses": Asking, "goes": Asking, "plays": Asking,
		"get": Vague, "gets": Unlisted, "chat": Unlisted, "matched": Unlisted,
		// Only the -s form English spells.
		"matchs": Unlisted, "applys": Unlisted, "usees": Unlisted, "gos": Unlisted, "plaies": Unlisted,
	} {
		if got := l.Classify(word); got != want {
			t.Errorf("Classify(%q) = %d, want %d", word, got, want)
		}
	}
}

// ListWords gives a rule that cannot call Classify the words Classify gives each sense, each verb's one -s form among
// them, so a Swift or Kotlin rule judges a name as the Go rule does.
func TestListWordsGivesWhatClassifyGives(t *testing.T) {
	t.Parallel()
	l, err := ParseLexicon("[verbs]\nmatch\napply\nuse\nfocus\n[vague]\nget\n[predicates]\nis\n")
	if err != nil {
		t.Fatal(err)
	}
	for sense, want := range map[LexiconSense][]string{
		Acting: {"apply", "focus", "match", "use"},
		Asking: {"applies", "focuses", "is", "matches", "uses"},
		Vague:  {"get"},
	} {
		if got := l.ListWords(sense); !slices.Equal(got, want) {
			t.Errorf("ListWords(%d) = %q, want %q", sense, got, want)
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
		if _, err := ParseLexicon(text); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("ParseLexicon(%q) = %v, want an error saying %q", text, err, want)
		}
	}
}

// The lexicon the rule runs on parses, holds the banned verbs as vague, and the questions as predicates.
func TestTheLexiconParses(t *testing.T) {
	t.Parallel()
	l, err := ParseLexicon(LexiconText)
	if err != nil {
		t.Fatal(err)
	}
	for _, word := range []string{"get", "handle", "process", "perform", "execute", "do", "manage"} {
		if l.Classify(word) != Vague {
			t.Errorf("%q is not vague in verbs.txt", word)
		}
	}
	for _, word := range []string{"is", "has", "can", "should"} {
		if l.Classify(word) != Asking {
			t.Errorf("%q is not a predicate in verbs.txt", word)
		}
	}
}
