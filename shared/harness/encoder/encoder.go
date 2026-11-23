// Package encoder stands in for searchtext encodings no migration has shipped: formats 8 and 9, which a store's
// rebuild tests ask for to watch rows move from one format to the next (shared/searchtext/rebuild). Each writes one
// marked token in place of another, so BM25 ranks the same rows the same in every format, and an index still holding
// a row's old postings shows as the old word.
package encoder

import (
	"fmt"
	"io/fs"
	"strings"
	"testing"
	"testing/fstest"

	"telephone.computer/shared/logtest"
	"telephone.computer/shared/searchtext"
)

// SpellWord is what format writes in place of matchword and before the sentinel: empty for a shipped format.
func SpellWord(format int64) string {
	return map[int64]string{8: "eightword", 9: "nineword"}[format]
}

// IndexTextAs is searchtext.IndexTextAs, with formats 8 and 9 too.
func IndexTextAs(format int64, text string) (string, error) {
	word := SpellWord(format)
	if word == "" {
		return searchtext.IndexTextAs(format, text)
	}
	return strings.NewReplacer("matchword", word, "message", word+"message", logtest.Sentinel, word+logtest.Sentinel).
		Replace(searchtext.IndexText7(text)), nil
}

// IgnoreFormat is an encoder's report of a format, for a test that does not count them.
func IgnoreFormat(int64) {}

// CopyMigrations copies a store's migrations through last, then adds one migration per format in formats that asks
// the store's search_rebuild row for it, in order, as a shipped format migration would.
func CopyMigrations(t testing.TB, migrations fs.FS, last string, formats ...int64) fstest.MapFS {
	copied := fstest.MapFS{}
	names, err := fs.Glob(migrations, "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		if name <= last {
			body, err := fs.ReadFile(migrations, name)
			if err != nil {
				t.Fatal(err)
			}
			copied[name] = &fstest.MapFile{Data: body}
		}
	}
	for i, format := range formats {
		request := fmt.Sprintf("UPDATE search_rebuild SET desired = %d;", format)
		copied[fmt.Sprintf("%04d_request_search_%d.sql", 9000+i, format)] = &fstest.MapFile{Data: []byte(request)}
	}
	return copied
}
