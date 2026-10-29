package mobile

import (
	"context"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// Replies as WhatsApp sends them (C150): an ExtendedTextMessage whose
// ContextInfo names the quoted message by its stanza id and its sender. The
// source names a person by a phone number or by a hidden id (LID) as it
// likes, so the sender a reply gives need not be the one the quoted message
// was stored under; the quote must find it either way.

func quoting(participant types.JID, stanza, quoted string) *waE2E.ContextInfo {
	return &waE2E.ContextInfo{StanzaID: proto.String(stanza), Participant: proto.String(participant.String()),
		QuotedMessage: &waE2E.Message{Conversation: proto.String(quoted)}}
}

// reply is a message with text and a quote, from sender in chat.
func (fixture *chatFixture) reply(t *testing.T, chat, sender types.JID, id, text string, context *waE2E.ContextInfo, at time.Time) {
	t.Helper()
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: sender, IsGroup: chat.Server == types.GroupServer},
			ID: types.MessageID(id), Timestamp: at},
		Message: &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(text), ContextInfo: context}},
	})
	fixture.waitFor(t, "the reply", `SELECT count(*) FROM local_event WHERE message_id LIKE ?`, "%:"+id)
}

func (fixture *chatFixture) timelineEvent(t *testing.T, conversation, idSuffix string) timelineEvent {
	t.Helper()
	for _, event := range fixture.timelineOf(t, conversation) {
		if len(event.MessageID) >= len(idSuffix) && event.MessageID[len(event.MessageID)-len(idSuffix):] == idSuffix {
			return event
		}
	}
	t.Fatalf("no message ending %s in %s", idSuffix, conversation)
	return timelineEvent{}
}

// quotedBy is what the app reads for a reply's quote: the message its reply link names, by the id the timeline gives.
func (fixture *chatFixture) quotedBy(t *testing.T, conversation string, reply timelineEvent) (timelineEvent, bool) {
	t.Helper()
	if reply.ReplyTo == nil {
		t.Fatalf("the reply has no reply link: %+v", reply)
	}
	found := callNative[readMessagesResponse](t, fixture.runtime, "readMessages", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, conversation), "messageIds": []string{reply.ReplyTo.MessageID}}))
	for _, event := range found.Events {
		if event.MessageID == reply.ReplyTo.MessageID {
			return event, true
		}
	}
	return timelineEvent{}, false
}

func TestAReplyThatNamesItsTargetsSenderByNumberQuotesATargetStoredUnderTheHiddenId(t *testing.T) {
	fixture := newChatFixture(t, "60123456941")
	peer := fixture.hearFromPeer(t, "2055550141")
	peerNumber := types.NewJID("15550100141", types.DefaultUserServer)
	if err := fixture.client.Client.Store.LIDs.PutLIDMapping(context.Background(), peer, peerNumber); err != nil {
		t.Fatal(err)
	}
	fixture.reply(t, peer, peer, "3EB0REPLY1", "yes please", quoting(peerNumber, "3EB0HELLO2055550141", "hello"), time.Now().Add(time.Minute).Truncate(time.Second))

	reply := fixture.timelineEvent(t, peer.String(), ":3EB0REPLY1")
	quoted, found := fixture.quotedBy(t, peer.String(), reply)
	if !found || quoted.Text != "hello" {
		t.Fatalf("the quote of a reply that names the sender by number = %+v, found %v; want the stored \"hello\"", quoted, found)
	}
}

func TestAReplyThatNamesItsTargetsSenderByHiddenIdQuotesATargetStoredUnderTheNumber(t *testing.T) {
	fixture := newChatFixture(t, "60123456942")
	group := fixture.joinGroup(t, "120363412345678971", groupSettings{topic: "Lunch", selfAdmin: true})
	creator := types.NewJID("20"+group.User[len(group.User)-8:], types.HiddenUserServer)
	member := types.NewJID("21"+group.User[len(group.User)-8:], types.HiddenUserServer)
	memberNumber := types.NewJID("15550100142", types.DefaultUserServer)
	// The member's message arrives before the source has told which number is which hidden id.
	fixture.client.Client.DangerousInternals().DispatchEvent(groupMessage(group, memberNumber, "3EB0TARGET2", &waE2E.Message{Conversation: proto.String("who has the car?")}))
	fixture.waitFor(t, "the member's message", `SELECT count(*) FROM local_event WHERE message_id LIKE ?`, "%:3EB0TARGET2")
	if err := fixture.client.Client.Store.LIDs.PutLIDMapping(context.Background(), member, memberNumber); err != nil {
		t.Fatal(err)
	}
	fixture.reply(t, group, creator, "3EB0REPLY2", "I do", quoting(member, "3EB0TARGET2", "who has the car?"), time.Now().Add(time.Minute).Truncate(time.Second))

	reply := fixture.timelineEvent(t, group.String(), ":3EB0REPLY2")
	quoted, found := fixture.quotedBy(t, group.String(), reply)
	if !found || quoted.Text != "who has the car?" {
		t.Fatalf("the quote of a reply that names the sender by hidden id = %+v, found %v; want the stored message", quoted, found)
	}
}

func TestAReplyToAMessageNotStoredYetQuotesItOnceItArrives(t *testing.T) {
	fixture := newChatFixture(t, "60123456943")
	peer := fixture.hearFromPeer(t, "2055550143")
	peerNumber := types.NewJID("15550100143", types.DefaultUserServer)
	if err := fixture.client.Client.Store.LIDs.PutLIDMapping(context.Background(), peer, peerNumber); err != nil {
		t.Fatal(err)
	}
	now := time.Now().Truncate(time.Second)
	fixture.reply(t, peer, peer, "3EB0REPLY3", "sounds good", quoting(peerNumber, "3EB0OLDER3", "dinner at 8?"), now.Add(time.Minute))
	reply := fixture.timelineEvent(t, peer.String(), ":3EB0REPLY3")
	if _, found := fixture.quotedBy(t, peer.String(), reply); found {
		t.Fatal("a quote of a message the phone does not have was found")
	}

	// The history delivers the older message, a day old, under the hidden id.
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info:    types.MessageInfo{MessageSource: types.MessageSource{Chat: peer, Sender: peer}, ID: "3EB0OLDER3", Timestamp: now.Add(-24 * time.Hour)},
		Message: &waE2E.Message{Conversation: proto.String("dinner at 8?")},
	})
	fixture.waitFor(t, "the older message", `SELECT count(*) FROM local_event WHERE message_id LIKE ?`, "%:3EB0OLDER3")
	reply = fixture.timelineEvent(t, peer.String(), ":3EB0REPLY3")
	if quoted, found := fixture.quotedBy(t, peer.String(), reply); !found || quoted.Text != "dinner at 8?" {
		t.Fatalf("the quote after the message arrived = %+v, found %v", quoted, found)
	}
}

func TestAReplyTheUserSendsCarriesTheQuoteSoWhatsAppShowsIt(t *testing.T) {
	fixture := newSendFixture(t, "60123456944")
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: fixture.peer, Sender: fixture.peer}, ID: "3EB0THEIRS4",
			Timestamp: time.Now().Add(-time.Minute).Truncate(time.Second)},
		Message: &waE2E.Message{Conversation: proto.String("Lunch at 12?")},
	})
	eventually(t, "the person's message", func() (bool, bool) {
		var count int
		if err := fixture.runtime.db.QueryRow(`SELECT count(*) FROM local_event WHERE message_id LIKE '%:3EB0THEIRS4'`).Scan(&count); err != nil {
			t.Fatal(err)
		}
		return true, count > 0
	})
	target := fixture.peer.String() + ":" + fixture.peer.String() + ":3EB0THEIRS4"
	sent := callSend[sendMessageResponse](t, fixture.runtime, "sendMessage", sendRequest(fixture.runtime, fixture.chat,
		map[string]any{"commandId": "reply-4", "text": "Yes, 12 works", "replyTo": map[string]any{"messageId": target}}))
	t.Logf("send outcome %q", sent.Outcome)
	_, message := fixture.sentMessage(t, "reply-4")
	context := message.GetExtendedTextMessage().GetContextInfo()
	if context.GetStanzaID() != "3EB0THEIRS4" || context.GetParticipant() != fixture.peer.String() ||
		context.GetQuotedMessage().GetConversation() != "Lunch at 12?" {
		t.Fatalf("the reply's context = stanza %q, participant %q, quoted %q; want the person's message so WhatsApp shows the quote",
			context.GetStanzaID(), context.GetParticipant(), context.GetQuotedMessage().GetConversation())
	}
}
