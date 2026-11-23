package verbs

import (
	"fmt"
	"strings"
)

type lexicon struct {
	verbs, vague, predicates map[string]bool
}

// A sense is what a name's first word makes of the function.
type sense int

const (
	unlisted sense = iota
	acting
	// asking answers a yes/no question, as a predicate or a verb's -s form does.
	asking
	vague
)

// parseLexicon refuses a word listed twice, since a word in two sections would mean two things.
func parseLexicon(text string) (lexicon, error) {
	l := lexicon{verbs: map[string]bool{}, vague: map[string]bool{}, predicates: map[string]bool{}}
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
			return lexicon{}, fmt.Errorf("verbs.txt:%d: %q comes before any [section]", i+1, word)
		case !isLowerWord(word):
			return lexicon{}, fmt.Errorf("verbs.txt:%d: %q is not one lower-case word", i+1, word)
		case listed[word]:
			return lexicon{}, fmt.Errorf("verbs.txt:%d: %q is listed twice", i+1, word)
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

func (l lexicon) classify(word string) sense {
	switch {
	case l.verbs[word]:
		return acting
	case l.predicates[word] || l.isThirdPerson(word):
		return asking
	case l.vague[word]:
		return vague
	}
	return unlisted
}

func (l lexicon) isThirdPerson(word string) bool {
	if base, ok := strings.CutSuffix(word, "ies"); ok && l.verbs[base+"y"] {
		return true
	}
	if base, ok := strings.CutSuffix(word, "es"); ok && l.verbs[base] {
		return true
	}
	base, ok := strings.CutSuffix(word, "s")
	return ok && l.verbs[base]
}
