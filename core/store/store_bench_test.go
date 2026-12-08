package store

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	coredb "telephone.computer/core/store/gen"
)

// walFrame is the size of one WAL frame of core.sqlite: a page and its frame header.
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
						return q.MarkPartDeleted(context.Background(), coredb.MarkPartDeletedParams{ChatID: seedChatID,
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
