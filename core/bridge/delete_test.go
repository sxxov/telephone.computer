package bridge

import (
	"bytes"
	"errors"
	"slices"
	"testing"
	"testing/synctest"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
)

// A message deleted for me goes from this phone, every part of it, with its reactions and the replies' copies of it,
// as a delete for me made on the primary phone takes it, while bridgev2 still holds it. An edit and a reaction the
// network sends for it afterwards bring nothing of it back, and nothing else of the chat goes.
func TestAMessageDeletedForMeGoesAndNoLaterEditOrReactionBringsItBack(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		message bridgev2.RemoteEvent
		// removed is a message its sender then deleted for everyone, whose placeholder WhatsApp deletes for me too.
		removed bool
	}{
		"a contact's text":  {message: makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel))},
		"the user's text":   {message: makeMessage(dm, "m1", me, 1, makeText(sink.Sentinel))},
		"an album of parts": {message: makeAlbum(dm, "m1", alice, 1, sink.Sentinel, sink.Sentinel)},
		"a placeholder":     {message: makeMessage(dm, "m1", alice, 1, makeText(sink.Sentinel)), removed: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ctx := t.Context()
			b, err := start(ctx, coreSQLite.Open(t), network.Database.Open(t), &world{})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(b.bridge.Stop)
			reply := quoteMessage("m1", makeMessage(dm, "m2", alice, 2, makeText("hello")))
			reply.Data.ReplyToUser, reply.Data.ReplyToQuote = alice.Sender, makeText(sink.Sentinel)
			if err := b.send(tc.message, reply, makeReaction("m1", alice, 3, "", "👍"),
				makeReaction("m2", me, 4, "", "😂")); err != nil {
				t.Fatal(err)
			}
			if tc.removed {
				if err := b.send(makeRemoval(dm, "m1", alice, 5)); err != nil {
					t.Fatal(err)
				}
			}
			before, err := b.readChatRows(ctx, dm)
			if err != nil {
				t.Fatal(err)
			}

			if err := b.matrix.DeleteForMe(ctx, store.MessagePart{Chat: before.chat.ID, Message: "m1"}); err != nil {
				t.Fatal(err)
			}
			if err := b.send(makeEdit(dm, "m1", alice, 6, sink.Sentinel), makeReaction("m1", me, 7, "", "🙏")); err != nil {
				t.Fatal(err)
			}
			got, err := b.readChatRows(ctx, dm)
			if err != nil {
				t.Fatal(err)
			}
			if slices.ContainsFunc(got.parts, func(m coredb.Message) bool { return m.SourceID == formatSourceID("m1") }) {
				t.Error("a part of the message deleted for me is still a row")
			}
			if len(got.parts) != 1 || got.parts[0].QuoteText != "" || got.parts[0].QuoteSender != "" {
				t.Errorf("the chat holds %d parts; want the reply alone, without its copy", len(got.parts))
			}
			if len(got.reactions) != 1 || got.reactions[0].SourceID != "m2" {
				t.Errorf("the chat holds %d reactions; want the one to the reply alone", len(got.reactions))
			}
		})
	}
}

// A send the network never took is deleted for me by its row: one the outbox still holds, waiting for its login, is
// left as it is with its staged file, and one that left it, failed while it still names its staged file, goes with
// the file.
func TestASendTheNetworkNeverTookIsDeletedForMeOnceTheOutboxLetsItGo(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	media := t.TempDir()
	photos := makePhotoFeatures()
	n := &world{features: photos, media: media}
	b, err := start(ctx, coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
		t.Fatal(err)
	}
	rows, err := b.readChatRows(ctx, dm)
	if err != nil {
		t.Fatal(err)
	}
	b.matrix.HoldOutbox(b.login.ID)
	name, fits, err := b.matrix.WriteStaged(bytes.NewReader([]byte(sink.Sentinel)))
	if err != nil || !fits {
		t.Fatal(err)
	}
	photo := &OutboxFile{Kind: event.MsgImage, Staged: name, Name: "photo.jpg", Mime: "image/jpeg"}
	rowid, err := b.matrix.SendViaOutbox(ctx, rows.chat.ID, OutboxText{At: deriveEventTime(2), File: photo})
	if err != nil {
		t.Fatal(err)
	}
	unsent := store.MessagePart{Rowid: rowid, Chat: rows.chat.ID}

	if err := b.matrix.DeleteForMe(ctx, unsent); !errors.Is(err, ErrDeleteWhileSending) {
		t.Fatalf("a delete for me of a waiting send = %v; want ErrDeleteWhileSending", err)
	}
	held, err := b.readChatRows(ctx, dm)
	if err != nil {
		t.Fatal(err)
	}
	if len(held.parts) != 2 || held.parts[1].Status != corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK {
		t.Error("the refused delete changed the waiting send's row")
	}
	if left := listStagedFiles(t, media); !slices.Equal(left, []string{readSendStagedName(t, b.store, rowid)}) {
		t.Errorf("the media directory holds %d files after the refused delete; want the waiting send's alone", len(left))
	}

	// The send fails and leaves the outbox naming its file, as a retryable failure keeps it.
	if err := b.store.Write(ctx, func(q *coredb.Queries) error {
		if err := q.SetMessageStatus(ctx, coredb.SetMessageStatusParams{
			Status: corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE, Rowid: rowid}); err != nil {
			return err
		}
		return q.ReleaseSend(ctx, rowid)
	}); err != nil {
		t.Fatal(err)
	}
	if err := b.matrix.DeleteForMe(ctx, unsent); err != nil {
		t.Fatal(err)
	}
	got, err := b.readChatRows(ctx, dm)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.parts) != 1 || got.parts[0].SourceID != formatSourceID("m1") {
		t.Errorf("the chat holds %d parts; want the contact's alone", len(got.parts))
	}
	if left := listStagedFiles(t, media); len(left) != 0 {
		t.Errorf("the media directory holds %d files; want the failed send's gone with it", len(left))
	}
	if err := b.matrix.DeleteForMe(ctx, unsent); !errors.Is(err, store.ErrNoMessage) {
		t.Errorf("a second delete for me = %v; want ErrNoMessage", err)
	}
}

// A reaction the user queued, while the outbox held their login, to a message they then delete for me never reaches
// the network: bridgev2 still holds the message, so the erase lets the reaction go.
func TestAReactionQueuedToAMessageDeletedForMeNeverReachesTheNetwork(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		n := &world{}
		b := startReactions(t, n)
		b.matrix.HoldOutbox(b.login.ID)
		if err := b.reactFromApp(t.Context(), 3, "👍"); err != nil {
			t.Fatal(err)
		}
		chat, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		if err := b.matrix.DeleteForMe(t.Context(), store.MessagePart{Chat: chat.chat.ID, Message: "m1"}); err != nil {
			t.Fatal(err)
		}
		b.reportState(t, status.StateConnected, "")
		if err := b.matrix.WakeOutbox(t.Context(), b.login.ID); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if len(n.reacted) > 0 {
			t.Errorf("the network was sent %q; want nothing", n.reacted)
		}
		if left, err := b.readReactionCommands(t.Context()); err != nil || len(left) > 0 {
			t.Errorf("the outbox holds reaction commands %v (%v), want none", left, err)
		}
	})
}
