package disk_test

import (
	"database/sql"
	"path/filepath"
	"slices"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/disk"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// What the core keeps of Get's and Generate's answers reads back as it was kept, while the core still has the file
// open: a flag for each message answered, each message's options in its Space, with their words, and a none mark.
func TestRepliesReadBackAsTheCoreKeptThem(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	s, err := store.Open(t.Context(), filepath.Join(dir, "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := s.Write(t.Context(), func(q *coredb.Queries) error {
		account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: "testnet", LoginID: "account"})
		if err != nil {
			return err
		}
		chat, err := q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: "chat", AccountID: account,
			Capabilities: "{}"})
		if err != nil {
			return err
		}
		for i, id := range []string{"m1", "m2"} {
			if _, err := q.InsertMessage(t.Context(), coredb.InsertMessageParams{ChatID: chat, SourceID: sql.NullString{
				String: id, Valid: true}, Sender: "alice", SortTs: int64(i), Text: "Lunch?",
				Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, Kind: corev1.RowKind_ROW_KIND_MESSAGE}); err != nil {
				return err
			}
		}
		asked := []store.ReplyTarget{{ID: "m1"}, {ID: "m2"}}
		if _, err := store.KeepReplies(t.Context(), q, "chat", "space", asked, []*apiv1.FlaggedMessage{
			{Id: "m1", Options: []*apiv1.SuggestionOption{{Text: "yes"}, {Text: "no"}}}, {Id: "m2"},
		}); err != nil {
			return err
		}
		_, err = store.KeepGeneratedReply(t.Context(), q, "chat", "space", asked[1], nil)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	flags, options := disk.ReadReplies(t, dir)
	if !slices.Equal(flags, []string{"m1", "m2"}) {
		t.Errorf("the flags read back as %v, want both messages'", flags)
	}
	if len(options) != 1 || options[0].Message != "m1" || options[0].Space != "space" ||
		!slices.Equal(options[0].Texts, []string{"yes", "no"}) {
		t.Errorf("the options read back as %v, want m1's two in the Space", options)
	}
	if marks := disk.ReadReplyNone(t, dir); !slices.Equal(marks, []disk.HeldNone{{Message: "m2", Space: "space"}}) {
		t.Errorf("the none marks read back as %v, want m2's in the Space", marks)
	}
}
