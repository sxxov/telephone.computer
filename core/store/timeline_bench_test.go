package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// largeChat is the size of the chat the first-snapshot benchmarks open.
const largeChat = 50_000

// makeLargeChat returns seedKey's chat's largeChat messages from four senders, the user among them. Every fifth replies
// to the message three before it.
func makeLargeChat() []coredb.InsertMessageParams {
	senders := []string{"alice", "bob", "carol", "me"}
	messages := make([]coredb.InsertMessageParams, largeChat)
	for i := range messages {
		m := makeMessage(senders[i%len(senders)], int64(i)*1000,
			fmt.Sprintf("message %d of a long chat, about as long as most", i))
		// A network message id as long as WhatsApp's.
		m.SourceID = sql.NullString{String: fmt.Sprintf("3EB0%016X", i), Valid: true}
		if i%5 == 4 {
			m.ReplyTo = fmt.Sprintf("3EB0%016X", i-3)
		}
		messages[i] = m
	}
	return messages
}

// seedLargeChat writes seedKey's chat with makeLargeChat's messages as history arrives: a transaction per thousand. It
// returns how long the writes took.
func seedLargeChat(s *Store) (time.Duration, error) {
	began := time.Now()
	if err := s.Write(context.Background(), seedChat); err != nil {
		return 0, err
	}
	for batch := range slices.Chunk(makeLargeChat(), 1000) {
		var rowids []int64
		if err := s.Write(context.Background(), insertMessages(&rowids, batch...)); err != nil {
			return 0, err
		}
	}
	return time.Since(began), nil
}

var errFirstUpdate = errors.New("the first update arrived")

// observeFirstSnapshot observes the chat's newest rows and returns at its first update, which it checks is a full
// snapshot.
func observeFirstSnapshot(s *Store, limit uint32) error {
	err := s.ObserveTimeline(context.Background(),
		&corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: limit}, time.UTC,
		func(response *corev1.ObserveTimelineResponse) error {
			if !response.Snapshot || len(response.Rows) != int(limit) {
				return fmt.Errorf("first update: snapshot %v with %d rows", response.Snapshot, len(response.Rows))
			}
			return errFirstUpdate
		})
	if errors.Is(err, errFirstUpdate) {
		return nil
	}
	return err
}

// From ObserveTimeline's call to its first update on a started core: what a chat screen waits for before its first
// frame.
func BenchmarkFirstSnapshotOfA50kMessageChat(b *testing.B) {
	s := coreSQLite.Open(b)
	took, err := seedLargeChat(s)
	if err != nil {
		b.Fatal(err)
	}
	b.Logf("wrote %d messages in %v", largeChat, took.Round(time.Millisecond))
	for _, limit := range []uint32{50, 200} {
		b.Run(fmt.Sprintf("window=%d", limit), func(b *testing.B) {
			for b.Loop() {
				if err := observeFirstSnapshot(s, limit); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

// The first snapshot of the same chat at window=200 once the server flagged every tenth message, half of them holding
// a paid Space's options: what a chat with suggestions waits for, its flags, options and Space read with its rows.
func BenchmarkFirstSnapshotOfA50kMessageChatWithReplies(b *testing.B) {
	s := coreSQLite.Open(b)
	if _, err := seedLargeChat(s); err != nil {
		b.Fatal(err)
	}
	writeHeldSpaces(b, s, &apiv1.Space{Id: "space", Name: "Family", Entitlement: &apiv1.Entitlement{},
		SelectAll: true})
	var flagged []ReplyTarget
	var answered []*apiv1.FlaggedMessage
	for i := 0; i < largeChat; i += 10 {
		id := fmt.Sprintf("3EB0%016X", i)
		flagged = append(flagged, ReplyTarget{ID: id})
		m := &apiv1.FlaggedMessage{Id: id}
		if i%20 == 0 {
			m.Options = []*apiv1.SuggestionOption{{Text: "Sure, see you then", MemoryIds: []string{"memory"}},
				{Text: "Can we do Friday instead?"}}
		}
		answered = append(answered, m)
	}
	if err := s.Write(context.Background(), func(q *coredb.Queries) error {
		_, err := KeepReplies(context.Background(), q, seedKey, "space", flagged, answered)
		return err
	}); err != nil {
		b.Fatal(err)
	}
	b.Run("window=200", func(b *testing.B) {
		for b.Loop() {
			if err := observeFirstSnapshot(s, 200); err != nil {
				b.Fatal(err)
			}
		}
	})
}

// Start's open and migration check, then the first snapshot, then close: a cold process opening that chat first. It
// opens a path of its own, again and again.
func BenchmarkOpenThenFirstSnapshotOfA50kMessageChat(b *testing.B) {
	path := filepath.Join(b.TempDir(), "core.sqlite")
	s, err := Open(context.Background(), path)
	if err != nil {
		b.Fatal(err)
	}
	if _, err := seedLargeChat(s); err != nil {
		b.Fatal(err)
	}
	if err := s.Close(); err != nil {
		b.Fatal(err)
	}
	if info, err := os.Stat(path); err == nil {
		b.Logf("core.sqlite is %.1f MB, %d bytes a message", float64(info.Size())/1e6, info.Size()/largeChat)
	}
	for b.Loop() {
		s, err := Open(context.Background(), path)
		if err != nil {
			b.Fatal(err)
		}
		if err := errors.Join(observeFirstSnapshot(s, 50), s.Close()); err != nil {
			b.Fatal(err)
		}
	}
}

// What each commit costs an open timeline whose rows it did not change: the read again and an empty Diff.
func BenchmarkTimelineReadAgainWithNoChange(b *testing.B) {
	s := coreSQLite.Open(b)
	if _, err := seedLargeChat(s); err != nil {
		b.Fatal(err)
	}
	read := func() []*corev1.TimelineRow {
		var rows []*corev1.TimelineRow
		if err := s.Read(context.Background(), func(q *coredb.Queries) (err error) {
			rows, _, err = readTimelineWindow(context.Background(), q, timelineView{chatKey: seedKey, zone: time.UTC,
				now: time.Now()}, newest, 50)
			return err
		}); err != nil {
			b.Fatal(err)
		}
		return rows
	}
	sent := read()
	for b.Loop() {
		if _, changed := Diff(sent, read(), corev1.NewObserveTimelineResponse); changed {
			b.Fatal("the rows changed")
		}
	}
}
