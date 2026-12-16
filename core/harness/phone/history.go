package phone

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/core/replay"
	"telephone.computer/core/replay/player"
)

// FindRecentHistory is player.FindRecordedHistory of the recent history, failing the test if the case recorded none.
func FindRecentHistory(t testing.TB, entries []replay.RecordingEntry) (*events.Message, *waHistorySync.HistorySync) {
	t.Helper()
	notice, chunk := player.FindRecordedHistory(entries, waE2E.HistorySyncType_RECENT)
	if chunk == nil {
		t.Fatal("the case holds no recent history chunk after its notification")
	}
	return notice, chunk
}
