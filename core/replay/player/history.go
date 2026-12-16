package player

import (
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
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
