// Package encoder stands in for tokenizer encodings no migration has shipped: formats 8 and 9, which a store's
// rebuild tests ask for to watch rows move from one format to the next (shared/tokenizer/rebuild). Each writes one
// marked token in place of another, so BM25 ranks the same rows the same in every format, and an index still holding
// a row's old postings shows as the old word.
package encoder

import (
	"strings"

	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/tokenizer"
)

// SpellWord is what format writes in place of matchword and before the sentinel: empty for a shipped format.
func SpellWord(format int64) string {
	return map[int64]string{8: "eightword", 9: "nineword"}[format]
}

// IndexTextAs is tokenizer.IndexTextAs, with formats 8 and 9 too.
func IndexTextAs(format int64, text string) (string, error) {
	word := SpellWord(format)
	if word == "" {
		return tokenizer.IndexTextAs(format, text)
	}
	return strings.NewReplacer("matchword", word, "message", word+"message", sink.Sentinel, word+sink.Sentinel).
		Replace(tokenizer.IndexText7(text)), nil
}

// IgnoreFormat is an encoder's report of a format, for a test that does not count them.
func IgnoreFormat(int64) {}
