package chat

import (
	"errors"
	"io"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// writeDraftChat writes a chat of the test network and returns its key.
func writeDraftChat(t *testing.T, s *store.Store) string {
	key := canon.FormatChatKey("testnet", "account", "c")
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: "testnet", LoginID: "account"})
		if err != nil {
			return err
		}
		_, err = q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: key, AccountID: account, Capabilities: "{}"})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return key
}

// A late SetDraft, from a screen that closed after another wrote, changes nothing: a revision at or below the stored
// one answers Stale, removing nothing and overwriting nothing, and the draft that stands keeps its text, its reply and
// its revision.
func TestASetDraftAtOrBelowTheStoredRevisionChangesNothing(t *testing.T) {
	t.Parallel()
	c, s := openService(t, app.Host{}, nil)
	key := writeDraftChat(t, s)
	newer := &corev1.SetDraftRequest{ChatKey: key, Text: sink.Sentinel, ReplyToKey: "7", Revision: 5}
	if answer, err := c.SetDraft(t.Context(), newer); err != nil || answer.GetKept() == nil {
		t.Fatalf("the first write answered kept %t (%v), want it kept", answer.GetKept() != nil, err)
	}
	late := map[string]*corev1.SetDraftRequest{
		"an older revision":              {ChatKey: key, Text: "older", Revision: 4},
		"the same revision":              {ChatKey: key, Text: "same", Revision: 5},
		"an older revision's removal":    {ChatKey: key, Revision: 3},
		"an older revision's lone reply": {ChatKey: key, ReplyToKey: "9", Revision: 1},
	}
	for name, write := range late {
		if answer, err := c.SetDraft(t.Context(), write); err != nil || answer.GetStale() == nil {
			t.Errorf("%s answered stale %t (%v), want stale", name, answer.GetStale() != nil, err)
		}
		if got := app.ReadDraft(t, c, key); got.GetText() != sink.Sentinel || got.GetReplyToKey() != "7" ||
			got.GetRevision() != 5 {
			t.Errorf("after %s the draft holds the text written %t, reply %q, revision %d; want the newer write's, "+
				"reply 7, revision 5", name, got.GetText() == sink.Sentinel, got.GetReplyToKey(), got.GetRevision())
		}
	}
}

// Once a draft is removed there is none stored, so the next write is taken whatever its revision, as after a send.
func TestASetDraftAfterARemovalIsTakenAtAnyRevision(t *testing.T) {
	t.Parallel()
	c, s := openService(t, app.Host{}, nil)
	key := writeDraftChat(t, s)
	for _, write := range []*corev1.SetDraftRequest{
		{ChatKey: key, Text: "first", Revision: 5},
		{ChatKey: key, Revision: 6},
		{ChatKey: key, Text: "again", Revision: 1},
	} {
		if answer, err := c.SetDraft(t.Context(), write); err != nil || answer.GetKept() == nil {
			t.Fatalf("revision %d answered kept %t (%v), want it kept", write.GetRevision(), answer.GetKept() != nil, err)
		}
	}
	if got := app.ReadDraft(t, c, key); got.GetText() != "again" || got.GetRevision() != 1 {
		t.Errorf("the draft is %q at revision %d, want the last write's", got.GetText(), got.GetRevision())
	}
}

// A draft for a chat the phone does not hold fails as a send to it does, and before Start both methods fail as the
// store's read does.
func TestSetDraftFailsForAChatThePhoneDoesNotHold(t *testing.T) {
	t.Parallel()
	c, _ := openService(t, app.Host{}, nil)
	missing := &corev1.SetDraftRequest{ChatKey: "missing", Text: "text", Revision: 1}
	if _, err := c.SetDraft(t.Context(), missing); !errors.Is(err, store.ErrNoChat) {
		t.Errorf("a draft for a missing chat: %v, want store.ErrNoChat", err)
	}
	unstarted := New(app.Host{}.Serve(), func() (*store.Store, error) { return nil, errNotStarted },
		func() (*bridge.Connector, error) { return nil, errNotStarted }, func() map[string]string { return nil },
		logging.New(io.Discard))
	if _, err := unstarted.SetDraft(t.Context(), missing); !errors.Is(err, errNotStarted) {
		t.Errorf("SetDraft before Start: %v, want the store's read's error", err)
	}
	if err := unstarted.ObserveDraft(t.Context(), &corev1.ObserveDraftRequest{}, nil); !errors.Is(err, errNotStarted) {
		t.Errorf("ObserveDraft before Start: %v, want the store's read's error", err)
	}
}
