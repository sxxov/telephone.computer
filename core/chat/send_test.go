package chat

import (
	"database/sql"
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
)

// sendable are the chats and timeline keys seedSendable writes.
type sendable struct {
	// chat is a chat's key, and elsewhere another's.
	chat, elsewhere string
	// held is a message of chat the network holds; pending a send it has not accepted; deleted a message deleted for
	// everyone; and other a message of elsewhere.
	held, pending, deleted, other string
}

// seedSendable writes sendable's chats and rows into s.
func seedSendable(t *testing.T, s *store.Store) sendable {
	ctx := t.Context()
	seeded := sendable{chat: "chat", elsewhere: "elsewhere"}
	keys := map[string]*string{"m1": &seeded.held, "": &seeded.pending, "m2": &seeded.deleted, "m3": &seeded.other}
	if err := s.Write(ctx, func(q *coredb.Queries) error {
		account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: "testnet", LoginID: "login"})
		if err != nil {
			return err
		}
		chats := map[string]int64{}
		for _, key := range []string{seeded.chat, seeded.elsewhere} {
			if chats[key], err = q.UpsertChat(ctx, coredb.UpsertChatParams{Key: key, AccountID: account,
				Capabilities: "{}"}); err != nil {
				return err
			}
		}
		for _, source := range []string{"m1", "", "m2", "m3"} {
			chat := chats[seeded.chat]
			if source == "m3" {
				chat = chats[seeded.elsewhere]
			}
			rowid, err := q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, Sender: "bob",
				SourceID: sql.NullString{String: source, Valid: source != ""},
				Status:   corev1.MessageStatus_MESSAGE_STATUS_DELIVERED})
			if err != nil {
				return err
			}
			*keys[source] = store.FormatTimelineKey(rowid)
		}
		return q.MarkPartDeleted(ctx, coredb.MarkPartDeletedParams{ChatID: chats[seeded.chat],
			SourceID: sql.NullString{String: "m2", Valid: true}})
	}); err != nil {
		t.Fatal(err)
	}
	return seeded
}

// A send goes to the chat's network only to a chat the phone holds, replying to none or to a message the network
// holds in that chat: a reply to a send it has not accepted, to a message deleted for everyone or to another chat's
// message fails before it reaches the network, and so do a chat key and a reply key that name nothing. With no Matrix
// side, a send that would go fails as the Matrix side's read does.
func TestASendGoesOnlyToAChatAndAReplyTheNetworkHolds(t *testing.T) {
	t.Parallel()
	c, s := openService(t, app.Host{}, nil)
	rows := seedSendable(t, s)
	unstarted := New(app.Host{}.Serve(), func() (*store.Store, error) { return nil, errNotStarted }, nil, nil, nil)
	if _, err := unstarted.Send(t.Context(), &corev1.SendRequest{ChatKey: rows.chat}); !errors.Is(err, errNotStarted) {
		t.Errorf("Send before Start: %v, want the store's read's error", err)
	}
	for name, tc := range map[string]struct {
		chat, replyTo string
		want          error
	}{
		"a chat the phone holds":            {chat: rows.chat, want: errNotStarted},
		"a reply to a message it holds":     {chat: rows.chat, replyTo: rows.held, want: errNotStarted},
		"a chat key that names no chat":     {chat: "nowhere", want: store.ErrNoChat},
		"a reply to a send not accepted":    {chat: rows.chat, replyTo: rows.pending, want: errReplyNotHeld},
		"a reply to a message deleted":      {chat: rows.chat, replyTo: rows.deleted, want: errReplyNotHeld},
		"a reply to another chat's message": {chat: rows.chat, replyTo: rows.other, want: errReplyNotHeld},
		"a reply key that names no message": {chat: rows.chat, replyTo: "999", want: store.ErrNoMessage},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := c.Send(t.Context(), &corev1.SendRequest{ChatKey: tc.chat, Text: "hi", ReplyToKey: tc.replyTo})
			if !errors.Is(err, tc.want) || got != nil {
				t.Errorf("Send = %v, %v; want %v", got, err, tc.want)
			}
		})
	}
}
