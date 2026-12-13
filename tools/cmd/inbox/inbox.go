package main

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
)

// The chats are one account's, the user's, whose login is self on a network of the tool's own: no connector runs it,
// so the core never syncs, sends or deletes them, and no real account's chat shares a key with them.
const (
	network = "fake"
	self    = "me"
)

// line is one message: who sent it (self for the user) and its text, a minute after the one before it.
type line struct {
	sender, text string
}

// fakeChat is one chat as the inbox lists it: its title, whether it is a group, how long ago its newest message came,
// how many of its newest messages are unread, and its messages, oldest first.
type fakeChat struct {
	id     string
	title  string
	group  bool
	ago    time.Duration
	unread int
	lines  []line
}

// chats are the inbox, newest first: enough rows and kinds for a tap to open a chat with a timeline, and the list to
// show unread counts, groups' senders and the user's own last message.
var chats = []fakeChat{
	{id: "aisyah", title: "Aisyah", ago: 2 * time.Minute, unread: 2, lines: []line{
		{self, "Are we still on for dinner tonight?"},
		{"aisyah", "Yes! 7:30 at the usual place"},
		{self, "Perfect, I'll book a table"},
		{"aisyah", "Running a bit late, the train is delayed again"},
		{"aisyah", "Be there by 7:45 🙏"},
	}},
	{id: "family", title: "Family", group: true, ago: 40 * time.Minute, unread: 5, lines: []line{
		{"mum", "Who is coming on Sunday?"},
		{"ben", "Me, and I'll bring dessert"},
		{self, "Count me in"},
		{"dara", "Same here 🎉"},
		{"mum", "Lunch at one then"},
		{"ben", "Can someone pick up grandma?"},
		{"dara", "I can, I'm passing that way"},
		{"mum", "Thank you ❤️"},
	}},
	{id: "ben", title: "Ben", ago: 3 * time.Hour, lines: []line{
		{"ben", "Did you see the photos from last weekend?"},
		{self, "Just did, they're amazing"},
		{"ben", "I'll send the rest tonight"},
		{self, "Thanks!"},
	}},
	{id: "bookclub", title: "Book club", group: true, ago: 26 * time.Hour, lines: []line{
		{"chen", "Next month's pick is up"},
		{"eli", "Halfway through already"},
		{self, "No spoilers please 😅"},
	}},
	{id: "chen", title: "Chen", ago: 3 * 24 * time.Hour, lines: []line{
		{self, "Can you send the file when you get a chance?"},
		{"chen", "Sent, check your email"},
	}},
	{id: "dara", title: "Dara", ago: 9 * 24 * time.Hour, lines: []line{
		{"dara", "Happy birthday! 🎂"},
		{self, "Thank you so much!"},
	}},
}

// names are the people of the chats, by their id on the network.
var names = map[string]string{
	"aisyah": "Aisyah", "mum": "Mum", "ben": "Ben", "dara": "Dara", "chen": "Chen", "eli": "Eli",
}

// Write writes the inbox into s, a core.sqlite that holds none of it, its newest message at now, in one write.
func Write(ctx context.Context, s *store.Store, now time.Time) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: network, LoginID: self})
		if err != nil {
			return err
		}
		for id, name := range names {
			if err := q.SetPerson(ctx, coredb.SetPersonParams{Network: network, ID: id, Name: name}); err != nil {
				return err
			}
		}
		for _, chat := range chats {
			if err := writeChat(ctx, q, account, chat, now); err != nil {
				return fmt.Errorf("chat %s: %w", chat.id, err)
			}
		}
		return nil
	})
}

// writeChat writes one chat and its messages, the newest chat.ago before now and each a minute after the one before,
// then its unread count and its place in the list.
func writeChat(ctx context.Context, q *coredb.Queries, account int64, chat fakeChat, now time.Time) error {
	kind := database.RoomTypeDM
	if chat.group {
		kind = database.RoomTypeDefault
	}
	id, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: canon.FormatChatKey(network, self, chat.id),
		AccountID: account, Kind: string(kind), Title: chat.title, Capabilities: "{}"})
	if err != nil {
		return err
	}
	newest := now.Add(-chat.ago)
	for i, message := range chat.lines {
		at := newest.Add(-time.Duration(len(chat.lines)-1-i) * time.Minute)
		// A received message is delivered, as the bridge writes an arrival; the user's own were read.
		status := corev1.MessageStatus_MESSAGE_STATUS_DELIVERED
		if message.sender == self {
			status = corev1.MessageStatus_MESSAGE_STATUS_READ
		}
		if _, err := q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: id,
			SourceID: sql.NullString{String: fmt.Sprintf("%s-%d", chat.id, i), Valid: true}, SortTs: at.UnixMilli(),
			Sender: message.sender, FromMe: message.sender == self, Text: message.text, Status: status,
			Kind: corev1.RowKind_ROW_KIND_MESSAGE}); err != nil {
			return err
		}
	}
	return q.NoteMessages(ctx, coredb.NoteMessagesParams{ID: id, Unread: int64(chat.unread),
		SortTs: newest.UnixMilli()})
}
