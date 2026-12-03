package bridge

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/simplevent"

	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
)

func TestDeletingAChatOrAccountErasesItsContentWithTheStoreOpen(t *testing.T) {
	t.Parallel()
	for name, remove := range map[string]func(context.Context, *bridged, coredb.Chat) error{
		"chat": func(ctx context.Context, b *bridged, chat coredb.Chat) error {
			return b.matrix.BotIntent().DeleteRoom(ctx, formatChatRoomID(chat.ID), false)
		},
		"account": func(ctx context.Context, b *bridged, _ coredb.Chat) error {
			return b.store.DeleteAccount(ctx, testNetwork, string(login))
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx := t.Context()
			path := filepath.Join(t.TempDir(), "core.sqlite")
			s, err := store.Open(ctx, path)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := s.Close(); err != nil {
					t.Error(err)
				}
			})
			b, err := start(ctx, s, templates.Empty.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel))); err != nil {
				t.Fatal("the bridge could not write the first message")
			}
			// Copy the first message into core.sqlite while the store stays open, then put another in the WAL.
			if err := s.Erase(ctx, func(*coredb.Queries) error { return nil }); err != nil {
				t.Fatal(err)
			}
			if err := b.send(makeMessage(dm, "m2", alice, 2, makeText(sink.Sentinel))); err != nil {
				t.Fatal("the bridge could not write the second message")
			}
			files := []string{path, path + "-wal"}
			for _, file := range files {
				if _, held, err := sink.FindSentinelInFile(file); err != nil || !held {
					t.Fatalf("%s holds none of the marker before deletion (%v)", filepath.Base(file), err)
				}
			}
			before, err := b.readChatRows(ctx, dm)
			if err != nil {
				t.Fatal(err)
			}
			if err := remove(ctx, b, before.chat); err != nil {
				t.Fatal(err)
			}
			for _, file := range files {
				if form, held, err := sink.FindSentinelInFile(file); err != nil || held {
					t.Errorf("%s after deletion holds marker: %t (%s), error: %v", filepath.Base(file), held, form, err)
				}
			}
			if _, err := b.readChatRows(ctx, dm); !errors.Is(err, sql.ErrNoRows) {
				t.Errorf("reading the deleted chat returned %v", err)
			}
		})
	}
}

// A message deleted on the network, for everyone or with its chat, leaves no copy of its text in core.sqlite or its
// WAL once bridgev2 has handled the delete, with the file open throughout, as the core keeps it: neither its own nor
// the copy a reply to it carried. The text is longer than a page, and the WAL holds it first, so the scan is seen to
// find it.
func TestADeletedMessagesTextLeavesCoreSQLiteAndItsWAL(t *testing.T) {
	t.Parallel()
	long := strings.Repeat(sink.Sentinel+" ", 200)
	// The user's reply m2 carries its copy of m1, which arrives after it with other text.
	reply := quoteMessage("m1", makeMessage(dm, "m2", me, 2, makeText("hello")))
	reply.Data.ReplyToUser, reply.Data.ReplyToQuote = alice.Sender, makeText(long)
	for name, tc := range map[string]struct {
		arrive  []bridgev2.RemoteEvent
		deleted bridgev2.RemoteEvent
	}{
		"deleted for everyone": {arrive: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText(long))},
			deleted: makeRemoval(dm, "m1", alice, 2)},
		"its chat deleted": {arrive: []bridgev2.RemoteEvent{makeMessage(dm, "m1", alice, 1, makeText(long))},
			deleted: &simplevent.ChatDelete{EventMeta: makeEventMeta(dm, bridgev2.RemoteEventChatDelete, me, 2)}},
		"a reply's copy of it, deleted for everyone": {
			arrive:  []bridgev2.RemoteEvent{reply, makeMessage(dm, "m1", alice, 1, makeText("hi"))},
			deleted: makeRemoval(dm, "m1", alice, 3)},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "core.sqlite")
			s, err := store.Open(t.Context(), path)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := s.Close(); err != nil {
					t.Error(err)
				}
			})
			b, err := start(t.Context(), s, templates.Empty.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(tc.arrive...); err != nil {
				t.Fatal(err)
			}
			if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
				t.Fatalf("the WAL holds none of the message to begin with (%v)", err)
			}
			if err := b.send(tc.deleted); err != nil {
				t.Fatal(err)
			}
			for _, p := range []string{path, path + "-wal"} {
				if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
					t.Errorf("once the delete is handled, %s holds the text (%s), %v", filepath.Base(p), form, err)
				}
			}
		})
	}
}
