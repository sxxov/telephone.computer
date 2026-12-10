package suggest_test

import (
	"database/sql"
	"slices"
	"testing"

	"telephone.computer/server/suggest"
)

// Members' flags of one group's messages union, and a flag already there stands: the answer for a window's messages on
// any member's copy is each one any member flagged, in the window's order. Another conversation's flag of the same
// message id is not the group's, and a chat never registered is flagged nothing.
func TestMembersFlagsOfAGroupUnion(t *testing.T) {
	t.Parallel()
	carls, dans := suggest.Chat{Owner: "carl", Key: "chat-carl"}, suggest.Chat{Owner: "dan", Key: "chat-dan"}
	f := control.Open(t)
	register(t, f, map[suggest.Chat]string{anas: group, bobs: group, carls: "group-other"})
	for _, flags := range []struct {
		chat suggest.Chat
		ids  []string
	}{{anas, []string{"m3"}}, {bobs, []string{"m1", "m3"}}, {carls, []string{"m2"}}, {dans, []string{"m4"}}} {
		writeControl(t, f, func(tx *sql.Tx) error {
			return suggest.MarkReplyable(t.Context(), tx, flags.chat, flags.ids)
		})
	}
	window := []string{"m3", "m2", "m1", "m4"}
	for c, want := range map[suggest.Chat][]string{anas: {"m3", "m1"}, bobs: {"m3", "m1"}, carls: {"m2"}, dans: nil} {
		var got []string
		if err := f.Read(t.Context(), func(tx *sql.Tx) (err error) {
			got, err = suggest.ListReplyable(t.Context(), tx, c, window)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got, want) {
			t.Errorf("%v's copy: flagged %q, want %q", c, got, want)
		}
	}
	var flags int
	if err := f.Read(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM replyable").Scan(&flags)
	}); err != nil {
		t.Fatal(err)
	}
	if flags != 3 {
		t.Errorf("%d flags, want one for each message flagged on a registered chat: 3", flags)
	}
}
