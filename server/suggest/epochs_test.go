package suggest_test

import (
	"database/sql"
	"errors"
	"testing"

	"telephone.computer/server/suggest"
)

// A search reads epochs only for a flagged target: one no member's window flagged is refused, since an invalidation
// counts flagged targets alone and a row for it would outlive an edit or a delete of it. Once flagged, it is read.
func TestEpochsAreReadOnlyForAFlaggedTarget(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	addFamily(t, f)
	register(t, f, map[suggest.Chat]string{anas: group, bobs: group})
	read := func() error {
		return f.Read(t.Context(), func(tx *sql.Tx) error {
			_, err := suggest.ReadEpochs(t.Context(), tx, family, key.Target, map[string][]string{bobs.Owner: {bobs.Key}})
			return err
		})
	}
	if err := read(); !errors.Is(err, suggest.ErrNotFlagged) {
		t.Errorf("ReadEpochs of an unflagged target answered %v, want %v", err, suggest.ErrNotFlagged)
	}
	markTarget(t, f)
	if err := read(); err != nil {
		t.Errorf("ReadEpochs of a flagged target answered %v, want its epochs", err)
	}
}
