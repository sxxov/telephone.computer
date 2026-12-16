package phone

import (
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types/events"

	"telephone.computer/core/replay"
)

// FindRecentHistory returns a case's recent history notification, the phone's message, and the chunk the tap fetched
// for it.
func FindRecentHistory(t testing.TB, entries []replay.RecordingEntry) (*events.Message, *waHistorySync.HistorySync) {
	t.Helper()
	var notice *events.Message
	for _, entry := range entries {
		switch line := entry.Decoded.(type) {
		case *events.Message:
			if line.Message.GetProtocolMessage().GetHistorySyncNotification().GetSyncType() ==
				waE2E.HistorySyncType_RECENT {
				notice = line
			}
		case *events.HistorySync:
			if notice != nil && line.Data.GetSyncType() == waHistorySync.HistorySync_RECENT {
				return notice, line.Data
			}
		}
	}
	t.Fatal("the case holds no recent history chunk after its notification")
	return nil, nil
}
