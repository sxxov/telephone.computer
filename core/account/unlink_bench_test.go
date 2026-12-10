package account

import (
	"database/sql"
	"strconv"
	"strings"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// Unlinking an account of 500 chats, each a portal with a room as bridgev2 makes them, holding 20 messages from a
// person of its own. This measures bridgev2's portal cleanup and the account's single SQLite erase against a 2 s
// budget on the Mac.
func BenchmarkUnlinkingAnAccountOf500Chats(b *testing.B) {
	for b.Loop() {
		b.StopTimer()
		u := startUnlinking(b, 500)
		if made, err := u.bridge.GetAllPortalsWithMXID(b.Context()); err != nil || len(made) != 500 {
			b.Fatalf("the bench made %d portals with rooms (%v); want 500", len(made), err)
		}
		writeChatMessages(b, u, 500, 20)
		key := canon.FormatAccountKey("testnet", string(u.login.ID))
		b.StartTimer()
		if _, err := u.service.Unlink(b.Context(), &corev1.UnlinkRequest{AccountKey: key}); err != nil {
			b.Fatal(err)
		}
		b.StopTimer()
		if left, err := u.bridge.GetAllPortalsWithMXID(b.Context()); err != nil || len(left) != 0 {
			b.Fatalf("%d portals are left after the unlink (%v); want none", len(left), err)
		}
		b.StartTimer()
	}
}

// writeChatMessages writes messages messages into each of the account's first chats, each chat's from a person of its
// own, whose row names them, as the Matrix side writes what the network sends.
func writeChatMessages(b *testing.B, u *linkedBridge, chats, messages int) {
	ctx := b.Context()
	err := u.store.Write(ctx, func(q *coredb.Queries) error {
		for n := range chats {
			key := u.makePortalKey(n)
			chat, err := q.LoadChat(ctx, canon.FormatChatKey("testnet", string(u.login.ID), string(key.ID)))
			if err != nil {
				return err
			}
			sender := "person" + strconv.Itoa(n)
			if err := q.SetPerson(ctx, coredb.SetPersonParams{Network: "testnet", ID: sender,
				Name: "A person named " + sender}); err != nil {
				return err
			}
			for m := range messages {
				if _, err := q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat.ID, Sender: sender,
					SourceID: sql.NullString{String: "m" + strconv.Itoa(m), Valid: true}, SortTs: int64(m),
					Text: strings.Repeat("a message of some length ", 4), Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED,
					Kind: corev1.RowKind_ROW_KIND_MESSAGE,
				}); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		b.Fatal(err)
	}
}
