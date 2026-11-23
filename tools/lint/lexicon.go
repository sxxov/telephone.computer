package lint

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

// Lexicon is verbs.txt parsed: the first words a function's name may take, by what each makes of the function.
type Lexicon struct {
	verbs, vague, predicates map[string]bool
	// thirdPersons are the verbs' -s forms, each spelled as English spells it.
	thirdPersons map[string]bool
}

// A LexiconSense is what a name's first word makes of the function.
type LexiconSense int

const (
	Unlisted LexiconSense = iota
	Acting
	// Asking answers a yes/no question, as a predicate or a verb's -s form does.
	Asking
	Vague
)

// ParseLexicon refuses a word listed twice, since a word in two sections would mean two things.
func ParseLexicon(text string) (Lexicon, error) {
	l := Lexicon{
		verbs: map[string]bool{}, vague: map[string]bool{}, predicates: map[string]bool{},
		thirdPersons: map[string]bool{},
	}
	sections := map[string]map[string]bool{"[verbs]": l.verbs, "[vague]": l.vague, "[predicates]": l.predicates}
	listed := map[string]bool{}
	var section map[string]bool
	for i, line := range strings.Split(text, "\n") {
		word, _, _ := strings.Cut(line, "#")
		word = strings.TrimSpace(word)
		switch {
		case word == "":
		case sections[word] != nil:
			section = sections[word]
		case section == nil:
			return Lexicon{}, fmt.Errorf("verbs.txt:%d: %q comes before any [section]", i+1, word)
		case !isLowerWord(word):
			return Lexicon{}, fmt.Errorf("verbs.txt:%d: %q is not one lower-case word", i+1, word)
		case listed[word]:
			return Lexicon{}, fmt.Errorf("verbs.txt:%d: %q is listed twice", i+1, word)
		default:
			listed[word] = true
			section[word] = true
		}
	}
	for verb := range l.verbs {
		l.thirdPersons[spellThirdPerson(verb)] = true
	}
	return l, nil
}

func isLowerWord(word string) bool {
	return !strings.ContainsFunc(word, func(r rune) bool { return r < 'a' || r > 'z' })
}

// spellThirdPerson spells a verb's -s form as English does: -ies after a consonant and y, -es after a hissing sound
// or an o (matches, goes), and -s after anything else.
func spellThirdPerson(verb string) string {
	if base, ok := strings.CutSuffix(verb, "y"); ok && base != "" && !strings.ContainsAny(base[len(base)-1:], "aeiou") {
		return base + "ies"
	}
	for _, ending := range []string{"s", "x", "z", "ch", "sh", "o"} {
		if strings.HasSuffix(verb, ending) {
			return verb + "es"
		}
	}
	return verb + "s"
}

func (l Lexicon) Classify(word string) LexiconSense {
	switch {
	case l.verbs[word]:
		return Acting
	case l.predicates[word] || l.thirdPersons[word]:
		return Asking
	case l.vague[word]:
		return Vague
	}
	return Unlisted
}

// ListWords returns, sorted, every word Classify gives sense, the verbs' -s forms among them, for a rule that cannot
// call Classify, as a regex cannot.
func (l Lexicon) ListWords(sense LexiconSense) []string {
	var words []string
	for _, set := range []map[string]bool{l.verbs, l.vague, l.predicates, l.thirdPersons} {
		words = slices.AppendSeq(words, maps.Keys(set))
	}
	words = slices.DeleteFunc(words, func(word string) bool { return l.Classify(word) != sense })
	slices.Sort(words)
	return slices.Compact(words)
}
