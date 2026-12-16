package player_test

import (
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/harness/phone"
	"telephone.computer/core/replay"
	"telephone.computer/shared/harness/sink"
)

// The connector downloads history blobs itself, so the test uses the same client download path.
func TestTheMediaHostServesRecordedHistoryChunks(t *testing.T) {
	t.Parallel()
	chunks := readRecordedMediaChunks(t, "pairing-history")
	synctest.Test(t, func(t *testing.T) {
		checked := &sink.T{TB: t}
		defer func() {
			if reported := checked.End(); len(reported) > 0 {
				t.Errorf("the player reported %q", reported)
			}
			// Whatsmeow can still be finishing a SQLite write after closing the client and store.
			// Let it finish before TempDir removes the database's directory.
			synctest.Wait()
		}()
		server := phone.New(checked)
		client := server.LinkDevice(user)
		if err := client.Connect(); err != nil {
			t.Fatal(err)
		}
		for i, chunk := range chunks {
			notice, err := server.KeepMediaHistory(chunk.Data, chunk.Notification)
			if err != nil {
				t.Fatalf("keeping chunk %d: %v", i, err)
			}
			blob, err := client.Download(t.Context(), notice)
			if err != nil {
				t.Fatalf("fetching chunk %d: %v", i, err)
			}
			got, err := replay.DecodeHistory(blob)
			if err != nil {
				t.Fatalf("opening chunk %d: %v", i, err)
			}
			if !proto.Equal(got, chunk.Data) {
				t.Errorf("chunk %d: fetched %d conversations, unlike the recorded %d", i,
					len(got.GetConversations()), len(chunk.Data.GetConversations()))
			}
		}
	})
}

func readRecordedMediaChunks(t *testing.T, name string) []*events.HistorySync {
	var chunks []*events.HistorySync
	for _, entry := range phone.ReadRecordedCase(t, name) {
		if chunk, ok := entry.Decoded.(*events.HistorySync); ok {
			chunks = append(chunks, chunk)
		}
	}
	if len(chunks) == 0 {
		t.Fatalf("the case %s holds no history chunk", name)
	}
	return chunks
}

// readRecordedChunk is the named case's largest history chunk, by its conversations, as the recorder's tap fetched it.
func readRecordedChunk(t *testing.T, name string) *events.HistorySync {
	var largest *events.HistorySync
	for _, chunk := range readRecordedMediaChunks(t, name) {
		if largest == nil || len(chunk.Data.GetConversations()) > len(largest.Data.GetConversations()) {
			largest = chunk
		}
	}
	if largest == nil {
		t.Fatalf("the case %s holds no history chunk", name)
	}
	return largest
}
