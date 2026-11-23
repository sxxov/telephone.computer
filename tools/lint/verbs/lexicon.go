package verbs

import (
	"fmt"
	"strings"
)

// A lexicon is tools/lint/verbs.txt, its words by section.
type lexicon struct {
	verbs, vague, predicates map[string]bool
}

// A sense is what a name's first word makes of the function.
type sense int

const (
	// unlisted is a word the lexicon does not hold.
	unlisted sense = iota
	// acting is a verb: the function does something.
	acting
	// asking is a predicate or a verb's -s form: the function answers a yes/no question.
	asking
	// vague is a verb that names no action.
	vague
)

// parseLexicon reads a lexicon: a word a line under a [verbs], [vague] or [predicates] header, # starting a comment.
// A word is listed once, since a word in two sections would mean two things.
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

// classify returns what word, a name's first, makes of the function.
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

// isThirdPerson reports whether word is the -s form of a verb: offers, matches, applies.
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
