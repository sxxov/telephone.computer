package player

import (
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core/replay"
)

// ServeHistoryNotification has the account's phone send notice, its history notification message as a case recorded
// it, now and naming kept, a chunk KeepMediaHistory keeps, in place of the recorded chunk the player cannot serve.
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

// FindRecordedHistory returns a case's history notification of kind, the phone's message, and the chunk recorded after
// it, the fetched blob the notification names: the last notification of kind before the first chunk of kind that
// follows one. It returns nils when the case recorded no such chunk.
func FindRecordedHistory(entries []replay.RecordingEntry, kind waE2E.HistorySyncType) (*events.Message,
	*waHistorySync.HistorySync,
) {
	var notice *events.Message
	for _, entry := range entries {
		switch line := entry.Decoded.(type) {
		case *events.Message:
			if notification := line.Message.GetProtocolMessage().GetHistorySyncNotification(); notification != nil &&
				notification.GetSyncType() == kind {
				notice = line
			}
		case *events.HistorySync:
			if notice != nil && int32(line.Data.GetSyncType()) == int32(kind) {
				return notice, line.Data
			}
		}
	}
	return nil, nil
}
