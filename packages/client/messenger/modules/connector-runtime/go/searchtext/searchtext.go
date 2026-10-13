// Package searchtext is the text-search tokenization rule of C105, shared with
// the server's memory search through tests/fixtures/search-tokenization.json.
//
// An FTS5 table indexes IndexText(text) with the unicode61 tokenizer and
// remove_diacritics 2, which folds case and diacritics for English and Malay.
// unicode61 keeps a run of Chinese characters as one token, so each run is
// written instead as its single characters and overlapping two-character
// pairs: a one- or two-character Chinese query then finds its token in the
// index. A longer Chinese query matches every pair it contains, and the caller
// confirms the exact run on the matched rows with instr().
package searchtext

import (
	"strings"
	"unicode"
)

// Tokenizer is the FTS5 tokenize option every C105 index uses.
const Tokenizer = "unicode61 remove_diacritics 2"

// chinese reports a Han script character. The fixture's vectors use the
// same Unicode property as JavaScript's \p{Script=Han}.
func chinese(char rune) bool {
	return unicode.Is(unicode.Han, char)
}

// separator ends a query term: white space, or a control character that the
// FTS5 expression must never carry.
func separator(char rune) bool {
	return unicode.Is(unicode.White_Space, char) || unicode.IsControl(char)
}

// searchable reports whether a non-Chinese segment holds a character that
// unicode61 indexes by default (letters, numbers and private use).
func searchable(segment string) bool {
	return strings.ContainsFunc(segment, func(char rune) bool {
		return unicode.IsLetter(char) || unicode.IsNumber(char) || unicode.Is(unicode.Co, char)
	})
}

type segment struct {
	text    string
	chinese bool
}

// segments splits text into maximal runs of Chinese and of other characters.
func segments(text string) []segment {
	var parts []segment
	start, inRun := 0, false
	for index, char := range text {
		if isChinese := chinese(char); index == 0 || isChinese != inRun {
			if index > 0 {
				parts = append(parts, segment{text: text[start:index], chinese: inRun})
			}
			start, inRun = index, isChinese
		}
	}
	if text != "" {
		parts = append(parts, segment{text: text[start:], chinese: inRun})
	}
	return parts
}

// pairs lists a run's overlapping two-character pairs in order.
func pairs(run []rune) []string {
	found := make([]string, 0, max(len(run)-1, 0))
	for index := 0; index+1 < len(run); index++ {
		found = append(found, string(run[index:index+2]))
	}
	return found
}

// IndexText is what the index stores for a message: the text with each run
// of Chinese characters replaced by its single characters and then its
// pairs, joined to each other and to the surrounding text by single spaces
// (明天见 → 明 天 见 明天 天见). Text without Chinese is unchanged.
func IndexText(text string) string {
	parts := segments(text)
	pieces := make([]string, 0, len(parts))
	for _, part := range parts {
		if !part.chinese {
			pieces = append(pieces, part.text)
			continue
		}
		run := []rune(part.text)
		tokens := make([]string, 0, 2*len(run)-1)
		for _, char := range run {
			tokens = append(tokens, string(char))
		}
		pieces = append(pieces, strings.Join(append(tokens, pairs(run)...), " "))
	}
	return strings.Join(pieces, " ")
}

// Plan is how one typed query searches an IndexText index.
type Plan struct {
	// Match is an FTS5 expression of quoted terms joined by AND, without a
	// column filter; empty when the query has nothing to search for.
	Match string
	// Confirm lists the Chinese runs of three or more characters; a row
	// matches only if its text contains each of them (instr()).
	Confirm []string
}

func quote(term string) string {
	return `"` + strings.ReplaceAll(term, `"`, `""`) + `"`
}

// unique keeps the first occurrence of each value, in order.
type unique struct {
	values []string
	seen   map[string]bool
}

func (list *unique) add(value string) {
	if !list.seen[value] {
		list.seen[value] = true
		list.values = append(list.values, value)
	}
}

func newUnique() unique {
	return unique{values: []string{}, seen: map[string]bool{}}
}

// ParseQuery plans a typed query. Each white-space separated word is split
// into Chinese runs and other text. A Chinese run of one character matches
// its character and one of two its pair; a longer run matches all its pairs
// and is confirmed. Other text is one unicode61 phrase with prefix matching,
// so "kafe" finds "Kafé" and "kafeteria". All terms must match.
func ParseQuery(query string) Plan {
	terms, confirm := newUnique(), newUnique()
	for _, word := range strings.FieldsFunc(query, separator) {
		for _, part := range segments(word) {
			run := []rune(part.text)
			switch {
			case part.chinese && len(run) < 3:
				terms.add(quote(part.text))
			case part.chinese:
				for _, pair := range pairs(run) {
					terms.add(quote(pair))
				}
				confirm.add(part.text)
			case searchable(part.text):
				terms.add(quote(part.text) + "*")
			}
		}
	}
	return Plan{Match: strings.Join(terms.values, " AND "), Confirm: confirm.values}
}
