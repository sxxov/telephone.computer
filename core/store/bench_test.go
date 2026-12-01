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

	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/encoder"
)

// largeChat is the size of the chat the first-snapshot benchmarks open.
const largeChat = 50_000

// seedLargeChat writes seedKey's chat with largeChat messages from four senders, the user among them, as history
// arrives: a transaction per thousand. Every fifth replies to the message three before it. It returns how long the
// writes took.
func seedLargeChat(s *Store) (time.Duration, error) {
	began := time.Now()
	if err := s.Write(context.Background(), seedChat); err != nil {
		return 0, err
	}
	senders := []string{"alice", "bob", "carol", "me"}
	const batch = 1000
	for start := 0; start < largeChat; start += batch {
		messages := make([]coredb.InsertMessageParams, 0, batch)
		for i := start; i < min(start+batch, largeChat); i++ {
			m := makeMessage(senders[i%len(senders)], int64(i)*1000,
				fmt.Sprintf("message %d of a long chat, about as long as most", i))
			// A network message id as long as WhatsApp's.
			m.SourceID = sql.NullString{String: fmt.Sprintf("3EB0%016X", i), Valid: true}
			if i%5 == 4 {
				m.ReplyTo = fmt.Sprintf("3EB0%016X", i-3)
			}
			messages = append(messages, m)
		}
		var rowids []int64
		if err := s.Write(context.Background(), insertMessages(&rowids, messages...)); err != nil {
			return 0, err
		}
	}
	return time.Since(began), nil
}

var errFirstUpdate = errors.New("the first update arrived")

// observeFirstSnapshot observes the chat's newest rows and returns at its first update, which it checks is a full
// snapshot.
func observeFirstSnapshot(s *Store, limit uint32) error {
	err := s.ObserveTimeline(context.Background(), &corev1.ObserveTimelineRequest{ChatKey: seedKey, Limit: limit}, time.UTC,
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

func BenchmarkRebuildStepOfA50kMessageChat(b *testing.B) {
	ctx := b.Context()
	path := filepath.Join(b.TempDir(), "core.sqlite")
	previous := openSearchFixture(b, path, encoder.CopyMigrations(b, Migrations, searchBeforeRebuild), encoder.IgnoreFormat)
	_, err := seedLargeChat(previous)
	if err := errors.Join(err, previous.Close()); err != nil {
		b.Fatal(err)
	}
	s := openSearchFixture(b, path, encoder.CopyMigrations(b, Migrations, searchWithRebuild, 8), encoder.IgnoreFormat)
	defer closeSearchFixture(b, s)
	var durations []time.Duration
	var next int64 = 7
	for b.Loop() {
		began := time.Now()
		done, err := s.RebuildSearchStep(ctx)
		durations = append(durations, time.Since(began))
		if err != nil {
			b.Fatal(err)
		}
		if done {
			b.StopTimer()
			if err := s.file.WriteQuiet(ctx, func(tx *sql.Tx) error {
				_, err := tx.ExecContext(ctx, "UPDATE search_rebuild SET desired = ?", next)
				return err
			}); err != nil {
				b.Fatal(err)
			}
			if next == 7 {
				next = 8
			} else {
				next = 7
			}
			b.StartTimer()
		}
	}
	slices.Sort(durations)
	p95 := durations[(len(durations)*95+99)/100-1]
	b.ReportMetric(float64(p95)/float64(time.Millisecond), "p95-ms")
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
			rows, err = readTimelineWindow(context.Background(), q, seedKey, newest, 50, time.UTC)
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

// What each commit costs an open conversation bar: the read again, with its history counted over a 50k-message chat
// and the held server state, naming a thousand funded chats, decoded, and an empty Diff.
func BenchmarkChatBarReadAgainWithNoChange(b *testing.B) {
	s := coreSQLite.Open(b)
	if _, err := seedLargeChat(s); err != nil {
		b.Fatal(err)
	}
	keys := make([]string, 1000)
	for i := range keys {
		keys[i] = fmt.Sprintf("%064x", i)
	}
	state, err := proto.Marshal(&apiv1.GetStateResponse{Funded: &apiv1.FundedChats{Keys: keys}})
	if err != nil {
		b.Fatal(err)
	}
	if err := s.Write(context.Background(), func(q *coredb.Queries) error {
		return q.SetServerState(context.Background(), coredb.SetServerStateParams{Etag: `"1"`, State: state})
	}); err != nil {
		b.Fatal(err)
	}
	read := func() []*corev1.ChatRow {
		var rows []*corev1.ChatRow
		if err := s.Read(context.Background(), func(q *coredb.Queries) error {
			chats, err := q.ListChatBar(context.Background(),
				coredb.ListChatBarParams{DirectKind: string(database.RoomTypeDM), Key: seedKey})
			for _, chat := range chats {
				funded, err := isChatFunded(context.Background(), q, chat.Key)
				if err != nil {
					return err
				}
				rows = append(rows, buildChatRow(chat, funded, testNetworks, time.Now()))
			}
			return err
		}); err != nil {
			b.Fatal(err)
		}
		if len(rows) != 1 || rows[0].History.Loaded != largeChat {
			b.Fatalf("the bar read %v; want the chat with its %d messages", rows, largeChat)
		}
		return rows
	}
	sent := read()
	for b.Loop() {
		if _, changed := Diff(sent, read(), corev1.NewObserveChatResponse); changed {
			b.Fatal("the row changed")
		}
	}
}

// walFrame is the size of one WAL frame of core.sqlite: a 4096-byte page and its 24-byte header.
const walFrame = 4096 + 24

// writeArrival writes one message to seedKey's chat in a transaction of its own, as the bridge writes a message as it
// arrives, with the network id n.
func writeArrival(s *Store, n int) error {
	m := makeMessage("alice", int64(n)*1000, fmt.Sprintf("message %d of a long chat, about as long as most", n))
	m.SourceID = sql.NullString{String: fmt.Sprintf("3EB0%016X", n), Valid: true}
	var rowids []int64
	return s.Write(context.Background(), insertMessages(&rowids, m))
}

// openStoreFile opens a file of seedKey's chat at a path of the benchmark's own, and returns the store and the path of
// its WAL.
func openStoreFile(b *testing.B) (*Store, string) {
	path := filepath.Join(b.TempDir(), "core.sqlite")
	s, err := Open(context.Background(), path)
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() {
		if err := s.Close(); err != nil {
			b.Error(err)
		}
	})
	if err := s.Write(context.Background(), seedChat); err != nil {
		b.Fatal(err)
	}
	return s, path + "-wal"
}

// What a message's arrival costs the timeline's writer: a transaction of one message, with SQLite's own checkpoints
// among them, every 1000 WAL pages.
func BenchmarkAnArrivingMessagesWrite(b *testing.B) {
	s, _ := openStoreFile(b)
	n := 0
	for b.Loop() {
		n++
		if err := writeArrival(s, n); err != nil {
			b.Fatal(err)
		}
	}
}

// What a delete for everyone costs the timeline's writer, by how many frames the WAL holds when it runs: as a Write,
// and as an Erase, whose checkpoint copies every page the WAL holds into the file and truncates it. The next message's
// write, which grows the WAL anew, is the "then" case. SQLite's own checkpoint keeps the WAL under 1000 frames.
func BenchmarkADeleteForEveryone(b *testing.B) {
	for _, frames := range []int64{0, 100, 900} {
		for _, how := range []string{"Write", "Erase", "Erase, then a message's write"} {
			b.Run(fmt.Sprintf("wal=%d/%s", frames, how), func(b *testing.B) {
				s, wal := openStoreFile(b)
				n := 0
				for b.Loop() {
					b.StopTimer()
					if err := fillWAL(s, wal, &n, frames); err != nil {
						b.Fatal(err)
					}
					deleted := func(q *coredb.Queries) error {
						return q.DeletePart(context.Background(), coredb.DeletePartParams{ChatID: seedChatID,
							SourceID: sql.NullString{String: fmt.Sprintf("3EB0%016X", n), Valid: true}})
					}
					if how != "Erase, then a message's write" {
						b.StartTimer()
					}
					write := s.Write
					if how != "Write" {
						write = s.Erase
					}
					if err := write(context.Background(), deleted); err != nil {
						b.Fatal(err)
					}
					b.StartTimer()
					if how == "Erase, then a message's write" {
						n++
						if err := writeArrival(s, n); err != nil {
							b.Fatal(err)
						}
					}
				}
			})
		}
	}
}

// fillWAL writes arriving messages until the WAL holds at least frames frames, and one more message, whose network id
// it leaves in n.
func fillWAL(s *Store, wal string, n *int, frames int64) error {
	for {
		*n++
		if err := writeArrival(s, *n); err != nil {
			return err
		}
		info, err := os.Stat(wal)
		if err != nil {
			return err
		}
		if info.Size() >= frames*walFrame {
			return nil
		}
	}
}
