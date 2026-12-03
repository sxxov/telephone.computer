package store

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/clipperhouse/uax29/v2/graphemes"
)

// initialsWords is how many of a name's words give its initials: two, as a given name and a family name do.
const initialsWords = 2

// deriveInitials returns what a letter avatar draws for a name when its row has no picture, as InboxRow.initials
// carries them, so neither app works them out: the first letter of each of the name's first two words that have one,
// upper-cased. "Aisyah Rahman" gives "AR", and "Daniel" gives "D". A letter is what the reader sees as one: a grapheme
// cluster (UAX #29) that starts with a letter, so it keeps its marks, and a Thai vowel or a Hindi conjunct stays whole.
// A modifier letter, such as the ʻokina, is no initial. Scripts without case keep their letters as written. Digits,
// symbols and emoji are never initials, so a name with no letter (a phone number, emoji alone, or no name) has none,
// and the avatar shows its symbol instead.
func deriveInitials(name string) string {
	var letters []string
	for word := range strings.FieldsSeq(name) {
		if letter, ok := findFirstLetter(word); ok {
			if letters = append(letters, strings.ToUpper(letter)); len(letters) == initialsWords {
				break
			}
		}
	}
	return strings.Join(letters, "")
}

// findFirstLetter returns word's first grapheme cluster that starts with a letter other than a modifier letter, and
// false when it has none.
func findFirstLetter(word string) (string, bool) {
	for clusters := graphemes.FromString(word); clusters.Next(); {
		cluster := clusters.Value()
		if r, _ := utf8.DecodeRuneInString(cluster); unicode.IsLetter(r) && !unicode.Is(unicode.Lm, r) {
			return cluster, true
		}
	}
	return "", false
}
