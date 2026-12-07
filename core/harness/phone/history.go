package phone

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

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

// ServeHistoryNotification has the account's phone send notice, its history notification message as a case recorded
// it, now and naming kept, a chunk KeepMediaHistory keeps, in place of the recorded chunk the fake cannot serve.
func (s *Server) ServeHistoryNotification(to types.JID, notice *events.Message,
	kept *waE2E.HistorySyncNotification) error {
	msg := *notice
	msg.Info.Timestamp = time.Now()
	protocol := proto.CloneOf(notice.Message.GetProtocolMessage())
	protocol.HistorySyncNotification = kept
	msg.Message = &waE2E.Message{ProtocolMessage: protocol}
	msg.RawMessage = msg.Message
	return s.ServePhoneMessage(to, &msg)
}
