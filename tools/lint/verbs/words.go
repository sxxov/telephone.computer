package verbs

import (
	"strings"
	"unicode"
)

// splitWords returns the lower-case words of an identifier, split at underscores, at each upper-case letter that
// follows a lower-case one, before the last letter of an acronym that a lower-case word goes on from, and around
// digits: parseChatRoomID is parse, chat, room, id; HTTPServer is http, server; chatIDs is chat, ids.
func splitWords(name string) []string {
	var words []string
	for piece := range strings.SplitSeq(name, "_") {
		runes := []rune(piece)
		start := 0
		for i := 1; i <= len(runes); i++ {
			if i == len(runes) || startsWord(runes, i) {
				words = append(words, strings.ToLower(string(runes[start:i])))
				start = i
			}
		}
	}
	return words
}

// startsWord reports whether a word begins at runes[i], for 0 < i < len(runes).
func startsWord(runes []rune, i int) bool {
	prev, this := runes[i-1], runes[i]
	switch {
	case unicode.IsDigit(prev) != unicode.IsDigit(this):
		return true
	case unicode.IsLower(prev) && unicode.IsUpper(this):
		return true
	case unicode.IsUpper(prev) && unicode.IsUpper(this) && i+1 < len(runes) && unicode.IsLower(runes[i+1]):
		// The plural of an acronym (IDs, URLs) ends in an s that begins no word.
		return runes[i+1] != 's' || i+2 < len(runes) && unicode.IsLower(runes[i+2])
	}
	return false
}
