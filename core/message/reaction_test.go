package message

import (
	"database/sql"
	"errors"
	"path/filepath"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
)

// errNotStarted stands in for the lifecycle's ErrNotStarted, which each read returns before Start.
var errNotStarted = errors.New("not started")

// reactedChat are the timeline keys of the rows seedReactedChat writes.
type reactedChat struct {
	// sent is a message the network holds, which the user reacted 👍 to and a contact ❤️; pending a send the network
	// has not accepted; deleted a message deleted for everyone.
	sent, pending, deleted string
}

// openService returns the message service over a core.sqlite of its own, which seedReactedChat has written, with
// no Matrix side: a call that reaches for it fails with errNotStarted, which shows it went on to the network.
func openService(t *testing.T) (*Service, reactedChat) {
	s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	var rows reactedChat
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		rows, err = seedReactedChat(t, q)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return New(func() (*store.Store, error) { return s, nil },
		func() (*bridge.Connector, error) { return nil, errNotStarted }), rows
}

// seedReactedChat writes a chat whose rows are reactedChat's, with the reactions they name.
func seedReactedChat(t *testing.T, q *coredb.Queries) (reactedChat, error) {
	ctx := t.Context()
	account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: "testnet", LoginID: "login"})
	if err != nil {
		return reactedChat{}, err
	}
	chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: "chat", AccountID: account, Capabilities: "{}"})
	if err != nil {
		return reactedChat{}, err
	}
	var keys []string
	for _, source := range []sql.NullString{{String: "m1", Valid: true}, {}, {String: "m2", Valid: true}} {
		rowid, err := q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, SourceID: source, Sender: "bob",
			Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, Kind: corev1.RowKind_ROW_KIND_MESSAGE})
		if err != nil {
			return reactedChat{}, err
		}
		keys = append(keys, store.FormatTimelineKey(rowid))
	}
	if err := q.MarkPartDeleted(ctx, coredb.MarkPartDeletedParams{ChatID: chat, SourceID: sql.NullString{String: "m2",
		Valid: true}}); err != nil {
		return reactedChat{}, err
	}
	// The user's reaction is first a row not marked theirs, as one from before the mark can be, then written again as
	// theirs, which marks it.
	for _, r := range []coredb.UpsertReactionParams{{Sender: "me", Emoji: "👍"}, {Sender: "me", Emoji: "👍",
		FromMe: true}, {Sender: "bob", Emoji: "❤️"}} {
		r.ChatID, r.SourceID = chat, "m1"
		if err := q.UpsertReaction(ctx, r); err != nil {
			return reactedChat{}, err
		}
	}
	return reactedChat{sent: keys[0], pending: keys[1], deleted: keys[2]}, nil
}

// Before Start, each method fails as the store's read does.
func TestEachMethodFailsAsItsReadDoesBeforeStart(t *testing.T) {
	t.Parallel()
	unstarted := New(func() (*store.Store, error) { return nil, errNotStarted },
		func() (*bridge.Connector, error) { return nil, errNotStarted })
	if _, err := unstarted.React(t.Context(), &corev1.ReactRequest{MessageKey: "1", Emoji: "👍"}); !errors.Is(err,
		errNotStarted) {
		t.Errorf("React before Start: %v, want the store's read's error", err)
	}
	if _, err := unstarted.Unreact(t.Context(), &corev1.UnreactRequest{MessageKey: "1", Emoji: "👍"}); !errors.Is(err,
		errNotStarted) {
		t.Errorf("Unreact before Start: %v, want the store's read's error", err)
	}
}

// A reaction goes to the network for a message it holds. One to a send it has not accepted, to a message deleted for
// everyone, or to a key that names no message fails before it reaches the network.
func TestAReactionGoesOnlyToAMessageTheNetworkHolds(t *testing.T) {
	t.Parallel()
	c, rows := openService(t)
	for name, tc := range map[string]struct {
		key  string
		want error
	}{
		"a message the network holds":  {key: rows.sent, want: errNotStarted},
		"a send not accepted yet":      {key: rows.pending, want: errNotHeld},
		"a message deleted for all":    {key: rows.deleted, want: errNotHeld},
		"a key that names no row":      {key: "999", want: store.ErrNoMessage},
		"a key no timeline row writes": {key: "m1", want: store.ErrNoMessage},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := c.React(t.Context(), &corev1.ReactRequest{MessageKey: tc.key, Emoji: "👍"})
			if !errors.Is(err, tc.want) || got != nil {
				t.Errorf("React = %v, %v; want %v", got, err, tc.want)
			}
		})
	}
}

// Taking back a reaction is queued for any message the network holds, as the user's reaction to it may still be on its
// way: which reaction of the user's it takes back, if any, is found as it is handed over (bridge's UnreactViaOutbox), so
// a contact's reaction with the same emoji is never taken back. A message the network does not hold has no reaction and
// is left as it is, and a key that names no message fails, before either reaches the network.
func TestTakingBackAReactionIsQueuedForAMessageTheNetworkHolds(t *testing.T) {
	t.Parallel()
	c, rows := openService(t)
	for name, tc := range map[string]struct {
		key, emoji string
		err        error
	}{
		"the user's own reaction":     {key: rows.sent, emoji: "👍", err: errNotStarted},
		"a contact's reaction":        {key: rows.sent, emoji: "❤️", err: errNotStarted},
		"a send not accepted yet":     {key: rows.pending, emoji: "👍"},
		"a key that names no message": {key: "999", emoji: "👍", err: store.ErrNoMessage},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := c.Unreact(t.Context(), &corev1.UnreactRequest{MessageKey: tc.key, Emoji: tc.emoji})
			if !errors.Is(err, tc.err) || err == nil && got == nil || err != nil && got != nil {
				t.Errorf("Unreact = %v, %v; want %v", got, err, tc.err)
			}
		})
	}
}
