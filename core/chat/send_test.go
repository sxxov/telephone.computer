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
	// chat is a chat's key, and elsewhere another's. chat's source says it takes files and any length of text;
	// elsewhere's says it takes no file and no text over five characters.
	chat, elsewhere string
	// held is a message of chat the network holds; pending a send it has not accepted; deleted a message deleted for
	// everyone; and other a message of elsewhere.
	held, pending, deleted, other string
}

// The room features a chat's source states, as JSON: one takes files, images, videos and audio of any type, and
// another takes only five characters of text, and no file.
const (
	takesFiles = `{"file":{"m.file":{"mime_types":{"*/*":2}},"m.image":{"mime_types":{"*/*":2}},` +
		`"m.video":{"mime_types":{"*/*":2}},"m.audio":{"mime_types":{"*/*":2}}}}`
	takesFiveCharacters = `{"max_text_length":5}`
)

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
		for key, features := range map[string]string{seeded.chat: takesFiles, seeded.elsewhere: takesFiveCharacters} {
			if chats[key], err = q.UpsertChat(ctx, coredb.UpsertChatParams{Key: key, AccountID: account,
				Capabilities: features}); err != nil {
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
				Status:   corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, Kind: corev1.RowKind_ROW_KIND_MESSAGE})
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
	unstarted := New(app.Host{}.Serve(), func() (*store.Store, error) { return nil, errNotStarted }, nil, nil, nil, nil)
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

// A text longer than the chat's source allows is refused as too long, counted in characters and not bytes, and writes
// no row; one of the allowed length goes on.
func TestATextLongerThanTheChatAllowsIsRefusedAndWritesNothing(t *testing.T) {
	t.Parallel()
	c, rows, _ := openBridgedService(t)
	if held := len(app.ReadTimeline(t, c, rows.elsewhere)); held != 1 {
		t.Fatalf("the chat is seeded with %d rows, want 1", held)
	}
	got, err := c.Send(t.Context(), &corev1.SendRequest{ChatKey: rows.elsewhere, Text: "abcdef"})
	if got.GetRefused().GetReason() != corev1.SendRefusal_SEND_REFUSAL_TOO_LONG || err != nil ||
		len(app.ReadTimeline(t, c, rows.elsewhere)) != 1 {
		t.Errorf("Send = %v, %v; want refused as too long with no row written", got, err)
	}
	for name, tc := range map[string]struct {
		text    string
		refused bool
	}{
		"six characters":                   {text: "abcdef", refused: true},
		"five characters":                  {text: "abcde"},
		"five characters of several bytes": {text: "héééé"},
		"six characters of several bytes":  {text: "héééé!", refused: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got, err := c.Send(t.Context(), &corev1.SendRequest{ChatKey: rows.elsewhere, Text: tc.text})
			refused := got.GetRefused().GetReason() == corev1.SendRefusal_SEND_REFUSAL_TOO_LONG
			if err != nil || refused != tc.refused || (!tc.refused && got.GetQueued().GetKey() == "") {
				t.Errorf("Send = %v, %v; want refused as too long: %v", got, err, tc.refused)
			}
		})
	}
}
