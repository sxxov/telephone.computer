// Package tokenizer is the one text-search tokenization of C60: the phone's message search and the server's memory
// search index and query text through it, in English, Chinese and Malay.
//
// An FTS5 table indexes IndexText(text) with the Tokenizer, unicode61 with remove_diacritics 2, which folds case and
// diacritics for English and Malay. unicode61 keeps a run of Chinese characters as one token, so each run is written
// instead as its single characters and overlapping two-character pairs: a one- or two-character Chinese query then
// finds its token in the index. A longer Chinese query matches every pair it contains, and the caller confirms the
// exact run on the matched rows with instr().
package tokenizer

import (
	"fmt"
	"strings"
	"unicode"
)

// Tokenizer is the FTS5 tokenize option every index of IndexText uses.
const Tokenizer = "unicode61 remove_diacritics 2"

// A format names the core migration that introduced its encoding and query plan.
const format7 = 7

// QueryMaxLength bounds a query, in characters: a search is the words a person types into one line, and longer input
// is not a query. It bounds the terms one search plans and matches.
const QueryMaxLength = 256

// isChinese reports a Han script character.
func isChinese(char rune) bool {
	return unicode.Is(unicode.Han, char)
}

// isSeparator reports whether char ends a query word: white space, or a control character that an FTS5 expression
// must never carry.
func isSeparator(char rune) bool {
	return unicode.Is(unicode.White_Space, char) || unicode.IsControl(char)
}

// isSearchable reports whether a run of other characters holds one that unicode61 indexes by default: a letter, a
// number or a private use character.
func isSearchable(run string) bool {
	return strings.ContainsFunc(run, func(char rune) bool {
		return unicode.IsLetter(char) || unicode.IsNumber(char) || unicode.Is(unicode.Co, char)
	})
}

type segment struct {
	text    string
	chinese bool
}

// splitSegments splits text into maximal runs of Chinese and of other characters.
func splitSegments(text string) []segment {
	var parts []segment
	start, inRun := 0, false
	for index, char := range text {
		if isChinese := isChinese(char); index == 0 || isChinese != inRun {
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

// listPairs lists a run's overlapping two-character pairs in order.
func listPairs(run []rune) []string {
	found := make([]string, 0, max(len(run)-1, 0))
	for index := 0; index+1 < len(run); index++ {
		found = append(found, string(run[index:index+2]))
	}
	return found
}

// IndexText is what an index stores for a text: the text with each run of Chinese characters replaced by its single
// characters and then its pairs, joined to each other and to the surrounding text by single spaces (明天见 becomes
// 明 天 见 明天 天见). Text without Chinese is unchanged.
func IndexText(text string) string { return IndexText7(text) }

// IndexTextAs returns the encoding for the format that wrote the postings.
func IndexTextAs(format int64, text string) (string, error) {
	switch format {
	case format7:
		return IndexText7(text), nil
	default:
		return "", fmt.Errorf("unknown search format %d", format)
	}
}

// IndexText7 and its helpers preserve the encoding of migration 0007.
func IndexText7(text string) string {
	parts := splitSegments(text)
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
		pieces = append(pieces, strings.Join(append(tokens, listPairs(run)...), " "))
	}
	return strings.Join(pieces, " ")
}

// Plan is how one typed query searches an index of IndexText.
type Plan struct {
	// Match is an FTS5 expression of quoted terms joined by AND, without a column filter. It is empty when the query
	// has nothing to search for, and then nothing matches.
	Match string
	// Confirm lists the Chinese runs of three or more characters: a row matches only if its text contains each of
	// them (instr()).
	Confirm []string
	// Any is Match's terms joined by OR: a row holding any of them matches, and BM25 ranks it by how many it holds and
	// how rare they are, as Space search's candidates are found from a target's words (RFC §7.5).
	Any string
}

func quote(term string) string {
	return `"` + strings.ReplaceAll(term, `"`, `""`) + `"`
}

// unique keeps the first occurrence of each value, in order.
type unique struct {
	values []string
	seen   map[string]bool
}

func newUnique() unique {
	return unique{values: []string{}, seen: map[string]bool{}}
}

func (list *unique) addValue(value string) {
	if !list.seen[value] {
		list.seen[value] = true
		list.values = append(list.values, value)
	}
}

// ParseQuery plans a typed query. Each word, separated by white space, is split into Chinese runs and other text. A
// Chinese run of one character matches its character and one of two its pair; a longer run matches all its pairs and
// is confirmed. Other text is one unicode61 phrase with prefix matching, so "kafe" finds "Kafé" and "kafeteria".
// Every term must match, and each is searched once.
func ParseQuery(query string) Plan { return parseQuery7(query) }

// ParseQueryAs plans a query against postings of the given format.
func ParseQueryAs(format int64, query string) (Plan, error) {
	switch format {
	case format7:
		return parseQuery7(query), nil
	default:
		return Plan{}, fmt.Errorf("unknown search format %d", format)
	}
}

// IsRebuildRangeOpen reports whether a rebuild still has a source range (cursor, highWater].
func IsRebuildRangeOpen(cursor, highWater int64) bool { return cursor < highWater }

// ParseQueryForRanges plans a query for each side of a rebuild's range (shared/tokenizer/rebuild): rows in (cursor,
// highWater] are matched in source, every other row in target. While no range is open the source plan is empty, and an
// empty plan matches nothing, so its side never reaches MATCH.
func ParseQueryForRanges(source, target, cursor, highWater int64, query string) (inSource, inTarget Plan, err error) {
	if IsRebuildRangeOpen(cursor, highWater) {
		if inSource, err = ParseQueryAs(source, query); err != nil {
			return Plan{}, Plan{}, err
		}
	}
	inTarget, err = ParseQueryAs(target, query)
	return inSource, inTarget, err
}

func parseQuery7(query string) Plan {
	terms, confirm := newUnique(), newUnique()
	for _, word := range strings.FieldsFunc(query, isSeparator) {
		for _, part := range splitSegments(word) {
			run := []rune(part.text)
			switch {
			case part.chinese && len(run) < 3:
				terms.addValue(quote(part.text))
			case part.chinese:
				for _, pair := range listPairs(run) {
					terms.addValue(quote(pair))
				}
				confirm.addValue(part.text)
			case isSearchable(part.text):
				terms.addValue(quote(part.text) + "*")
			}
		}
	}
	return Plan{Match: strings.Join(terms.values, " AND "), Confirm: confirm.values,
		Any: strings.Join(terms.values, " OR ")}
}
