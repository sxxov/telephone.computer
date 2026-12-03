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

// seeded are the timeline keys of the rows seed writes.
type seeded struct {
	// sent is a message the network holds, which the user reacted 👍 to and a contact ❤️; pending a send the network
	// has not accepted; deleted a message deleted for everyone.
	sent, pending, deleted string
}

// openService returns the message service over a core.sqlite of its own, which seed has written, with no Matrix side:
// a call that reaches for it fails with errNotStarted, which shows it went on to the network.
func openService(t *testing.T) (*Service, seeded) {
	s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	var rows seeded
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		rows, err = seed(t, q)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return New(func() (*store.Store, error) { return s, nil },
		func() (*bridge.Connector, error) { return nil, errNotStarted }), rows
}

// seed writes a chat whose rows are seeded's.
func seed(t *testing.T, q *coredb.Queries) (seeded, error) {
	ctx := t.Context()
	account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: "testnet", LoginID: "login"})
	if err != nil {
		return seeded{}, err
	}
	chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: "chat", AccountID: account, Capabilities: "{}"})
	if err != nil {
		return seeded{}, err
	}
	var keys []string
	for _, source := range []sql.NullString{{String: "m1", Valid: true}, {}, {String: "m2", Valid: true}} {
		rowid, err := q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, SourceID: source, Sender: "bob",
			Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
		if err != nil {
			return seeded{}, err
		}
		keys = append(keys, store.FormatTimelineKey(rowid))
	}
	if err := q.DeletePart(ctx, coredb.DeletePartParams{ChatID: chat, SourceID: sql.NullString{String: "m2",
		Valid: true}}); err != nil {
		return seeded{}, err
	}
	// The user's reaction is first a row not marked theirs, as one from before the mark can be, then written again as
	// theirs, which marks it.
	for _, r := range []coredb.UpsertReactionParams{{Sender: "me", Emoji: "👍"}, {Sender: "me", Emoji: "👍",
		FromMe: true}, {Sender: "bob", Emoji: "❤️"}} {
		r.ChatID, r.SourceID = chat, "m1"
		if err := q.UpsertReaction(ctx, r); err != nil {
			return seeded{}, err
		}
	}
	return seeded{sent: keys[0], pending: keys[1], deleted: keys[2]}, nil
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

// A reaction goes to the network for a message it holds. One to a send it has not accepted, or to a message deleted
// for everyone, is refused before it reaches the network; one to a key that names no message fails.
func TestAReactionGoesOnlyToAMessageTheNetworkHolds(t *testing.T) {
	t.Parallel()
	c, rows := openService(t)
	refused := corev1.ReactRefusal_REACT_REFUSAL_NOT_ALLOWED
	for name, tc := range map[string]struct {
		key     string
		refused corev1.ReactRefusal
		err     error
	}{
		"a message the network holds":  {key: rows.sent, err: errNotStarted},
		"a send not accepted yet":      {key: rows.pending, refused: refused},
		"a message deleted for all":    {key: rows.deleted, refused: refused},
		"a key that names no row":      {key: "999", err: store.ErrNoMessage},
		"a key no timeline row writes": {key: "m1", err: store.ErrNoMessage},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := c.React(t.Context(), &corev1.ReactRequest{MessageKey: tc.key, Emoji: "👍"})
			if !errors.Is(err, tc.err) || got.GetRefused().GetReason() != tc.refused {
				t.Errorf("React = %v, %v; want refused %v, %v", got, err, tc.refused, tc.err)
			}
		})
	}
}

// Taking back a reaction goes to the network only for one of the user's own: a contact's reaction with the same emoji
// is not the user's to take back, and a message with none of the user's is left as it is.
func TestTakingBackAReactionReachesOnlyTheUsersOwn(t *testing.T) {
	t.Parallel()
	c, rows := openService(t)
	for name, tc := range map[string]struct {
		key, emoji string
		err        error
	}{
		"the user's own reaction":     {key: rows.sent, emoji: "👍", err: errNotStarted},
		"a contact's reaction":        {key: rows.sent, emoji: "❤️"},
		"a message with none":         {key: rows.pending, emoji: "👍"},
		"a key that names no message": {key: "999", emoji: "👍", err: store.ErrNoMessage},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := c.Unreact(t.Context(), &corev1.UnreactRequest{MessageKey: tc.key, Emoji: tc.emoji})
			if !errors.Is(err, tc.err) || err == nil && got == nil {
				t.Errorf("Unreact = %v, %v; want %v", got, err, tc.err)
			}
		})
	}
}
