package ingest_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"

	"telephone.computer/server/harness/quoting"
	"telephone.computer/server/ingest"
	tenantdb "telephone.computer/server/store/tenant/gen"
	suggestdb "telephone.computer/server/suggest/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// Each bind hands the database the model's text as the row's text, and returns the database's error wrapped, so the
// text it quotes reaches neither the caller's error nor a log line of it, which still says what it was.
func TestTheBindsRevealTheTextOnlyToTheirInsert(t *testing.T) {
	t.Parallel()
	text := "Aisha's code is " + sink.Sentinel
	for name, bind := range map[string]func(context.Context, *quoting.DB) error{
		"a memory": func(ctx context.Context, db *quoting.DB) error {
			return ingest.AddMemory(ctx, tenantdb.New(db), tenantdb.AddMemoryParams{ID: "m1"}, sensitive.NewText(text))
		},
		"an option": func(ctx context.Context, db *quoting.DB) error {
			return ingest.AddOption(ctx, suggestdb.New(db), suggestdb.AddOptionParams{CacheID: 1}, sensitive.NewText(text))
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			w := sink.New(t)
			db := quoting.New(t, quoting.Exec)
			err := bind(t.Context(), db)
			if bound := db.ListBound(); len(bound) != 1 || !slices.Contains(bound[0], any(text)) {
				t.Errorf("made %d calls; want one, binding the text", len(bound))
			}
			var wrapped *sensitive.Err
			if !errors.As(err, &wrapped) || !errors.Is(err, quoting.ErrRefused) {
				t.Errorf("the bind returned %T, want the database's error wrapped in sensitive.WrapErr", err)
			}
			if form, held := sink.FindSentinel(fmt.Sprintf("%v %+v %#v", err, err, err)); held {
				t.Errorf("the error holds the text, %s", form)
			}
			logging.New(w).Error("the bind failed", logging.Attr.LogErr(err))
			sink.Clean(t, w, "the bind failed")
		})
	}
}
