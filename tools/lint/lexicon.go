package lint

import (
	"fmt"
	"slices"
	"strings"
)

// Lexicon is verbs.txt parsed: the first words a function's name may take, by what each makes of the function.
type Lexicon struct {
	verbs, vague, predicates map[string]bool
}

// A Sense is what a name's first word makes of the function.
type Sense int

const (
	Unlisted Sense = iota
	Acting
	// Asking answers a yes/no question, as a predicate or a verb's -s form does.
	Asking
	Vague
)

// ParseLexicon refuses a word listed twice, since a word in two sections would mean two things.
func ParseLexicon(text string) (Lexicon, error) {
	l := Lexicon{verbs: map[string]bool{}, vague: map[string]bool{}, predicates: map[string]bool{}}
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
	return l, nil
}

func isLowerWord(word string) bool {
	return !strings.ContainsFunc(word, func(r rune) bool { return r < 'a' || r > 'z' })
}

func (l Lexicon) Classify(word string) Sense {
	switch {
	case l.verbs[word]:
		return Acting
	case l.predicates[word] || l.isThirdPerson(word):
		return Asking
	case l.vague[word]:
		return Vague
	}
	return Unlisted
}

func (l Lexicon) isThirdPerson(word string) bool {
	if base, ok := strings.CutSuffix(word, "ies"); ok && l.verbs[base+"y"] {
		return true
	}
	if base, ok := strings.CutSuffix(word, "es"); ok && l.verbs[base] {
		return true
	}
	base, ok := strings.CutSuffix(word, "s")
	return ok && l.verbs[base]
}

// ListWords returns, sorted, every word Classify gives sense, the -s forms Asking accepts among them, for a rule that
// cannot call Classify, as a regex cannot.
func (l Lexicon) ListWords(sense Sense) []string {
	var words []string
	for _, section := range []map[string]bool{l.verbs, l.vague, l.predicates} {
		for word := range section {
			words = append(words, word)
		}
	}
	for verb := range l.verbs {
		words = append(words, verb+"s", verb+"es")
		if base, ok := strings.CutSuffix(verb, "y"); ok {
			words = append(words, base+"ies")
		}
	}
	words = slices.DeleteFunc(words, func(word string) bool { return l.Classify(word) != sense })
	slices.Sort(words)
	return slices.Compact(words)
}
