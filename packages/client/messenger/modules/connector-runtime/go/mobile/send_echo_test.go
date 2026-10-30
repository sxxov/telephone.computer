package mobile

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// A message the user sends from this phone is a message of the chat (C150):
// WhatsApp tells only the account's other devices of it, never this one, so
// the runtime saves it itself, as the account's own, at the source's time.

func (fixture *sendFixture) hear(t *testing.T, id, text string, at time.Time) {
	t.Helper()
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info:    types.MessageInfo{MessageSource: types.MessageSource{Chat: fixture.peer, Sender: fixture.peer}, ID: types.MessageID(id), Timestamp: at},
		Message: &waE2E.Message{Conversation: proto.String(text)},
	})
	eventually(t, "the person's "+id, func() (bool, bool) {
		var count int
		if err := fixture.runtime.db.QueryRow(`SELECT count(*) FROM local_event WHERE message_id LIKE ?`, "%:"+id).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return true, count > 0
	})
}

func (fixture *sendFixture) timeline(t *testing.T) []timelineEvent {
	t.Helper()
	return callNative[readTimelineResponse](t, fixture.runtime, "readTimeline", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.chat.AccountID, fixture.chat.ConversationID), "limit": 10})).Events
}

func TestASendFromThisPhoneIsTheAccountsOwnMessageAmongThePersonsByTimeWithoutAnEchoFromTheSource(t *testing.T) {
	fixture := newSendFixture(t, "60123456951")
	fixture.hear(t, "3EB0ASKED1", "Dinner tonight?", time.Now().Add(-time.Minute).Truncate(time.Second))

	sent := callSend[sendMessageResponse](t, fixture.runtime, "sendMessage", sendRequest(fixture.runtime, fixture.chat,
		map[string]any{"commandId": "answer-1", "text": "Yes, 8 works"}))
	if sent.Outcome != "saved" || sent.Record == nil || sent.Record.Status != "source_confirmed" {
		t.Fatalf("send = %+v", sent)
	}
	rawID, _ := fixture.sentMessage(t, "answer-1")
	record := eventually(t, "the send bound to its message", func() (*sendRecord, bool) {
		status := callSend[readSendStatusResponse](t, fixture.runtime, "readSendStatus", sendRequest(fixture.runtime, fixture.chat, map[string]any{"commandId": "answer-1"}))
		return status.Record, status.Record != nil && status.Record.Echo != nil
	})
	if record.Status != "source_confirmed" || record.Text != nil {
		t.Fatalf("the bound send = %+v; want confirmed, its words now the message's", record)
	}
	if fixture.server.sends() != 1 {
		t.Fatalf("the source took %d messages; the runtime's own copy must not go out again", fixture.server.sends())
	}

	// The person answers after it: their message is below the user's, which is above it in time.
	fixture.hear(t, "3EB0THANKS1", "Great, see you", time.Now().Add(time.Minute).Truncate(time.Second))
	timeline := fixture.timeline(t)
	if len(timeline) != 3 {
		t.Fatalf("timeline = %+v; want the question, the answer and the reply", timeline)
	}
	thanks, answer, asked := timeline[0], timeline[1], timeline[2]
	if thanks.Text != "Great, see you" || thanks.FromMe || asked.Text != "Dinner tonight?" || asked.FromMe {
		t.Fatalf("the person's messages = %+v and %+v", asked, thanks)
	}
	if answer.Text != "Yes, 8 works" || !answer.FromMe || answer.SenderID != fixture.chat.AccountID ||
		answer.MessageID != record.Echo.MessageID || answer.Status == nil || *answer.Status != "sent" {
		t.Fatalf("the user's answer = %+v; want the account's own message the send names, sent", answer)
	}

	// The person's read receipt names the message by the id the send used, and ticks it.
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Receipt{
		MessageSource: types.MessageSource{Chat: fixture.peer, Sender: fixture.peer},
		MessageIDs:    []types.MessageID{types.MessageID(rawID)}, Timestamp: time.Now(), Type: types.ReceiptTypeRead,
	})
	eventually(t, "the answer read", func() (bool, bool) {
		status := fixture.timeline(t)[1].Status
		return true, status != nil && *status == "read"
	})
}
