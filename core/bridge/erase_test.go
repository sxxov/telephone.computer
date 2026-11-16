package bridge

import (
	"path/filepath"
	"strings"
	"testing"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/simplevent"

	"telephone.computer/core/store"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqlitetest"
)

// A message deleted on the network, for everyone or with its chat, leaves no copy of its text in core.sqlite or its
// WAL once bridgev2 has handled the delete, with the file open throughout, as the core keeps it: neither its own nor
// the copy a reply to it carried. The text is longer than a page, and the WAL holds it first, so the scan is seen to
// find it.
func TestADeletedMessagesTextLeavesCoreSQLiteAndItsWAL(t *testing.T) {
	t.Parallel()
	long := strings.Repeat(logtest.Sentinel+" ", 200)
	// The user's reply m2 carries its copy of m1, which arrives after it with other text.
	reply := quoting("m1", sent(dm, "m2", me, 2, text("hello")))
	reply.Data.ReplyToUser, reply.Data.ReplyToQuote = alice.Sender, text(long)
	for name, tc := range map[string]struct {
		arrive  []bridgev2.RemoteEvent
		deleted bridgev2.RemoteEvent
	}{
		"deleted for everyone": {arrive: []bridgev2.RemoteEvent{sent(dm, "m1", alice, 1, text(long))},
			deleted: removed(dm, "m1", alice, 2)},
		"its chat deleted": {arrive: []bridgev2.RemoteEvent{sent(dm, "m1", alice, 1, text(long))},
			deleted: &simplevent.ChatDelete{EventMeta: in(dm, bridgev2.RemoteEventChatDelete, me, 2)}},
		"a reply's copy of it, deleted for everyone": {
			arrive:  []bridgev2.RemoteEvent{reply, sent(dm, "m1", alice, 1, text("hi"))},
			deleted: removed(dm, "m1", alice, 3)},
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
			b, err := start(t.Context(), s, sqlitetest.Empty.Open(t), &network{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			if err := b.send(tc.arrive...); err != nil {
				t.Fatal(err)
			}
			if _, held, err := logtest.FileHolds(path + "-wal"); err != nil || !held {
				t.Fatalf("the WAL holds none of the message to begin with (%v)", err)
			}
			if err := b.send(tc.deleted); err != nil {
				t.Fatal(err)
			}
			for _, p := range []string{path, path + "-wal"} {
				if form, held, err := logtest.FileHolds(p); err != nil || held {
					t.Errorf("once the delete is handled, %s holds the text (%s), %v", filepath.Base(p), form, err)
				}
			}
		})
	}
}
