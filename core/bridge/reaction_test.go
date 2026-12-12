package bridge

import (
	"context"
	"errors"
	"path/filepath"
	"reflect"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/harness/sink"
)

// reactFromApp is the user reacting with emoji to m1 from this device at their nth time, through the outbox's door.
func (b *bridged) reactFromApp(ctx context.Context, n int, emoji string) error {
	chat, err := b.readChatRows(ctx, dm)
	if err != nil {
		return err
	}
	return b.matrix.ReactViaOutbox(ctx, chat.chat.ID, OutboxPart{Message: "m1"}, emoji, deriveEventTime(n))
}

// unreactFromApp is the user taking back from this device, at their nth time, their reaction of emoji to m1.
func (b *bridged) unreactFromApp(ctx context.Context, n int, emoji string) error {
	chat, err := b.readChatRows(ctx, dm)
	if err != nil {
		return err
	}
	return b.matrix.UnreactViaOutbox(ctx, chat.chat.ID, OutboxPart{Message: "m1"}, emoji, deriveEventTime(n))
}

// readReactionCommands returns the user's reaction commands the outbox still holds in the dm, as their kinds.
func (b *bridged) readReactionCommands(ctx context.Context) ([]corev1.CommandKind, error) {
	chat, err := b.readChatRows(ctx, dm)
	if err != nil {
		return nil, err
	}
	var kinds []corev1.CommandKind
	err = b.store.Read(ctx, func(q *coredb.Queries) error {
		commands, err := q.ListTimelineReactionCommands(ctx, coredb.ListTimelineReactionCommandsParams{
			ChatKey: chat.chat.Key, React: corev1.CommandKind_COMMAND_KIND_REACT,
			Unreact: corev1.CommandKind_COMMAND_KIND_UNREACT})
		for _, command := range commands {
			kinds = append(kinds, command.Kind)
		}
		return err
	})
	return kinds, err
}

// startReactions starts a bridge of n whose dm holds alice's m1 and her 😂 to it. The chat names the user among its
// members, as a network's chat does: bridgev2 keeps a reaction's sender as a reference to a member's row, so a reaction
// by a user no chat names is refused.
func startReactions(t *testing.T, n *world) *bridged {
	members := bridgev2.ChatMemberMap{}.Set(bridgev2.ChatMember{EventSender: me}).
		Set(bridgev2.ChatMember{EventSender: alice})
	n.info = bridgev2.ChatInfo{Members: &bridgev2.ChatMemberList{MemberMap: members}}
	b, err := start(t.Context(), coreSQLite.Open(t), network.Database.Open(t), n)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(b.bridge.Stop)
	if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi")),
		makeReaction("m1", alice, 2, "", "😂")); err != nil {
		t.Fatal(err)
	}
	return b
}

// reactionCase is a case of the user's reactions from this device: on a network where a sender reacts more than once
// (many), the steps the user takes, the reactions then in the chat, and what reached the network.
type reactionCase struct {
	many  bool
	steps func(*bridged, context.Context) error
	want  []coredb.Reaction
	// reacted is what reached the network, in turn: each reaction's emoji, and "" for each taken back.
	reacted []string
}

// reactionCases are TestTheUsersReactionFromThisDeviceIsARowOfItsChat's. Each step is queued at once, as taps in quick
// succession are, and goes in its turn.
var reactionCases = map[string]reactionCase{
	"a reaction": {
		steps:   func(b *bridged, ctx context.Context) error { return b.reactFromApp(ctx, 3, "👍") },
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 3, "", "👍")},
		reacted: []string{"👍"},
	},
	"a new reaction replaces the user's": {
		steps: func(b *bridged, ctx context.Context) error {
			return errors.Join(b.reactFromApp(ctx, 3, "👍"), b.reactFromApp(ctx, 4, "❤️"))
		},
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 4, "", "❤️")},
		reacted: []string{"👍", "❤️"},
	},
	// A double tap, or a retry: bridgev2 has the reaction already, sends nothing and answers that it is done, and
	// the row stands as the first made it.
	"the same reaction twice": {
		steps: func(b *bridged, ctx context.Context) error {
			return errors.Join(b.reactFromApp(ctx, 3, "👍"), b.reactFromApp(ctx, 4, "👍"))
		},
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 3, "", "👍")},
		reacted: []string{"👍"},
	},
	// Taken back before the network had it: the taking back goes once the reaction has, and finds its row then.
	"a reaction taken back": {
		steps: func(b *bridged, ctx context.Context) error {
			return errors.Join(b.reactFromApp(ctx, 3, "👍"), b.unreactFromApp(ctx, 4, "👍"))
		},
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂")},
		reacted: []string{"👍", ""},
	},
	"taking back a reaction the user never made sends nothing": {
		steps:   func(b *bridged, ctx context.Context) error { return b.unreactFromApp(ctx, 3, "😂") },
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂")},
		reacted: nil,
	},
	"on a network where a sender reacts more than once, each reaction is kept": {
		many: true,
		steps: func(b *bridged, ctx context.Context) error {
			return errors.Join(b.reactFromApp(ctx, 3, "👍"), b.reactFromApp(ctx, 4, "❤️"))
		},
		want: []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 4, "❤️", "❤️"),
			expectReactionRow(me, 3, "👍", "👍")},
		reacted: []string{"👍", "❤️"},
	},
	"on a network where a sender reacts more than once, the reaction taken back alone goes": {
		many: true,
		steps: func(b *bridged, ctx context.Context) error {
			return errors.Join(b.reactFromApp(ctx, 3, "👍"), b.reactFromApp(ctx, 4, "❤️"),
				b.unreactFromApp(ctx, 5, "👍"))
		},
		want:    []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 4, "❤️", "❤️")},
		reacted: []string{"👍", "❤️", ""},
	},
}

// The user's reaction from this device is a row of its chat once the network has it, keyed as the network keys it,
// so taking it back from this device finds it; and taking it back removes its row. A contact's reaction stays, and
// the outbox holds nothing once each is answered.
func TestTheUsersReactionFromThisDeviceIsARowOfItsChat(t *testing.T) {
	t.Parallel()
	for name, tc := range reactionCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				n := &world{manyReactions: tc.many}
				b := startReactions(t, n)
				if err := tc.steps(b, t.Context()); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				got, err := b.readChatRows(t.Context(), dm)
				if err != nil || !reflect.DeepEqual(got.reactions, tc.want) {
					t.Errorf("reactions %+v, %v; want %+v", got.reactions, err, tc.want)
				}
				if !reflect.DeepEqual(n.reacted, tc.reacted) {
					t.Errorf("the network was sent %q; want %q", n.reacted, tc.reacted)
				}
				if left, err := b.readReactionCommands(t.Context()); err != nil || len(left) > 0 {
					t.Errorf("the outbox holds reaction commands %v (%v), want none", left, err)
				}
				if logged := b.errors.String(); logged != "" {
					t.Errorf("bridgev2 or this side logged errors: %s", logged)
				}
			})
		})
	}
}

// A reaction whose handler outlives bridgev2's wait is answered queued and done, with ErrHandlerBackgrounded: the
// reaction stays the outbox's, drawn as the user's, and no error is logged; its row is written once the network has it,
// and a reaction made meanwhile goes only after it.
func TestAReactionBridgev2AnswersLateIsWrittenWhenTheNetworkHasIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		held := make(chan struct{})
		n := &world{}
		n.reacting = func() {
			if len(n.reacted) == 0 {
				<-held
			}
		}
		b := startReactions(t, n)
		if err := b.reactFromApp(t.Context(), 3, "👍"); err != nil {
			t.Fatal(err)
		}
		time.Sleep(portalHandlerBackgroundAfter)
		synctest.Wait()
		if err := b.reactFromApp(t.Context(), 4, "❤️"); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		left, err := b.readReactionCommands(t.Context())
		if want := []corev1.CommandKind{corev1.CommandKind_COMMAND_KIND_REACT, corev1.CommandKind_COMMAND_KIND_REACT}; err != nil ||
			!reflect.DeepEqual(left, want) {
			t.Errorf("while the network holds the first the outbox holds %v (%v), want both reactions", left, err)
		}
		got, err := b.readChatRows(t.Context(), dm)
		if want := []coredb.Reaction{expectReactionRow(alice, 2, "", "😂")}; err != nil ||
			!reflect.DeepEqual(got.reactions, want) {
			t.Errorf("while the network holds the first the reactions are %+v (%v), want alice's alone", got.reactions, err)
		}
		if len(n.reacted) > 0 {
			t.Errorf("the network took %q before the first was answered, want nothing", n.reacted)
		}

		close(held)
		synctest.Wait()
		got, err = b.readChatRows(t.Context(), dm)
		if want := []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 4, "", "❤️")}; err != nil ||
			!reflect.DeepEqual(got.reactions, want) {
			t.Errorf("once the network had both the reactions are %+v (%v), want the user's second", got.reactions, err)
		}
		if want := []string{"👍", "❤️"}; !reflect.DeepEqual(n.reacted, want) {
			t.Errorf("the network was sent %q; want %q", n.reacted, want)
		}
		if left, err := b.readReactionCommands(t.Context()); err != nil || len(left) > 0 {
			t.Errorf("the outbox holds reaction commands %v (%v), want none", left, err)
		}
		if logged := b.errors.String(); logged != "" {
			t.Errorf("bridgev2 or this side logged errors: %s", logged)
		}
	})
}

// A reaction the network refuses leaves the outbox, so it is no longer drawn, and writes no row.
func TestAReactionBridgev2RefusesLeavesTheOutbox(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		b := startReactions(t, &world{})
		chat, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		if err := b.matrix.ReactViaOutbox(t.Context(), chat.chat.ID, OutboxPart{Message: "m9"}, "👍",
			deriveEventTime(3)); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if left, err := b.readReactionCommands(t.Context()); err != nil || len(left) > 0 {
			t.Errorf("the outbox holds reaction commands %v (%v), want the refused one gone", left, err)
		}
		got, err := b.readChatRows(t.Context(), dm)
		if want := []coredb.Reaction{expectReactionRow(alice, 2, "", "😂")}; err != nil ||
			!reflect.DeepEqual(got.reactions, want) {
			t.Errorf("reactions %+v (%v), want alice's alone", got.reactions, err)
		}
	})
}

// The user taking back a reaction the network never had, as it refused it, leaves the emoji in neither core.sqlite
// nor its WAL, with the file open throughout: taking a reaction back deletes it, whether or not it reached the network.
// The WAL holds the emoji first, so the scan is seen to find it.
func TestTakingBackAReactionTheNetworkNeverHadLeavesNoCopyOfIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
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
		b, err := start(t.Context(), s, network.Database.Open(t), &world{})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(b.bridge.Stop)
		if err := b.send(makeMessage(dm, "m1", alice, 1, makeText("hi"))); err != nil {
			t.Fatal(err)
		}
		chat, err := b.readChatRows(t.Context(), dm)
		if err != nil {
			t.Fatal(err)
		}
		if err := b.matrix.ReactViaOutbox(t.Context(), chat.chat.ID, OutboxPart{Message: "m9"}, sink.Sentinel,
			deriveEventTime(2)); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if _, held, err := sink.FindSentinelInFile(path + "-wal"); err != nil || !held {
			t.Fatalf("the WAL holds none of the emoji to begin with (%v)", err)
		}
		if err := b.matrix.UnreactViaOutbox(t.Context(), chat.chat.ID, OutboxPart{Message: "m9"}, sink.Sentinel,
			deriveEventTime(3)); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if left, err := b.readReactionCommands(t.Context()); err != nil || len(left) > 0 {
			t.Errorf("the outbox holds reaction commands %v (%v), want none", left, err)
		}
		for _, p := range []string{path, path + "-wal"} {
			if form, held, err := sink.FindSentinelInFile(p); err != nil || held {
				t.Errorf("once taken back, %s holds the emoji (%s), %v", filepath.Base(p), form, err)
			}
		}
	})
}

// A reaction handed to bridgev2 while the login is not logged in reaches no network and waits, still the outbox's;
// once the login connects it goes, and its row is written.
func TestAReactionMadeWhileTheLoginIsNotLoggedInWaitsThenGoes(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		n := &world{}
		b := startReactions(t, n)
		n.offline.Store(true)
		if err := b.reactFromApp(t.Context(), 3, "👍"); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		left, err := b.readReactionCommands(t.Context())
		if want := []corev1.CommandKind{corev1.CommandKind_COMMAND_KIND_REACT}; err != nil ||
			!reflect.DeepEqual(left, want) || len(n.reacted) > 0 {
			t.Fatalf("offline the outbox holds %v (%v) and the network had %q, want the reaction kept and nothing sent",
				left, err, n.reacted)
		}
		n.offline.Store(false)
		b.reportState(t, status.StateConnected, "")
		synctest.Wait()
		got, err := b.readChatRows(t.Context(), dm)
		if want := []coredb.Reaction{expectReactionRow(alice, 2, "", "😂"), expectReactionRow(me, 3, "", "👍")}; err != nil ||
			!reflect.DeepEqual(got.reactions, want) {
			t.Errorf("once connected the reactions are %+v (%v), want the user's 👍", got.reactions, err)
		}
		if want := []string{"👍"}; !reflect.DeepEqual(n.reacted, want) {
			t.Errorf("the network was sent %q; want %q", n.reacted, want)
		}
		if left, err := b.readReactionCommands(t.Context()); err != nil || len(left) > 0 {
			t.Errorf("the outbox holds reaction commands %v (%v), want none", left, err)
		}
	})
}
