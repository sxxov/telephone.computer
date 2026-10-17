package mobile

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/connector-runtime/localmatrix"
)

// Reacting to messages (M14), through the connector's own reaction handlers
// against fakeWhatsApp, and the reactions people send arriving through the
// bridge.

// sentReactions are the reactions the client put on the wire, oldest first, as
// whatsmeow kept them in its retry store.
func (fixture *chatFixture) sentReactions(t *testing.T) []*waE2E.ReactionMessage {
	t.Helper()
	rows, err := fixture.runtime.db.Query(`SELECT plaintext FROM whatsmeow_retry_buffer WHERE format = 'wa' ORDER BY timestamp, rowid`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var sent []*waE2E.ReactionMessage
	for rows.Next() {
		var plain []byte
		if err := rows.Scan(&plain); err != nil {
			t.Fatal(err)
		}
		var message waE2E.Message
		if err := proto.Unmarshal(plain, &message); err != nil {
			t.Fatal(err)
		}
		if reaction := message.GetReactionMessage(); reaction != nil {
			sent = append(sent, reaction)
		}
	}
	return sent
}

// newestMessage is the id of a chat's newest message as the timeline gives it.
func (fixture *chatFixture) newestMessage(t *testing.T, conversation string) string {
	t.Helper()
	page := callNative[readTimelineResponse](t, fixture.runtime, "readTimeline", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, conversation), "limit": 1}))
	if len(page.Events) != 1 {
		t.Fatalf("timeline of %s = %+v", conversation, page)
	}
	return page.Events[0].MessageID
}

func (fixture *chatFixture) react(t *testing.T, conversation, messageID string, emoji any) string {
	t.Helper()
	return callSend[reactToMessageResponse](t, fixture.runtime, "reactToMessage", sendRequest(fixture.runtime, fixture.chat(conversation),
		map[string]any{"messageId": messageID, "emoji": emoji})).Outcome
}

func (fixture *chatFixture) reactions(t *testing.T, conversation, messageID string) []reactionCount {
	t.Helper()
	response := callNative[readReactionsResponse](t, fixture.runtime, "readReactions", nativeRequest(t, fixture.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", fixture.account, conversation), "messageIds": []string{messageID}}))
	if len(response.Messages) == 0 {
		return nil
	}
	return response.Messages[0].Reactions
}

func TestReactingGoesThroughTheConnectorReplacesAndTakesBackTheAccountsReaction(t *testing.T) {
	fixture := newChatFixture(t, "60123456911")
	peer := fixture.hearFromPeer(t, "2055550111")
	messageID := fixture.newestMessage(t, peer.String())

	if got := fixture.react(t, peer.String(), messageID, "❤️"); got != "done" {
		t.Fatalf("react = %s", got)
	}
	sent := fixture.sentReactions(t)
	if len(sent) != 1 || sent[0].GetKey().GetID() != "3EB0HELLO2055550111" || sent[0].GetText() != "❤" {
		t.Fatalf("the source got %+v, want a heart on the peer's hello", sent)
	}
	if got := fixture.reactions(t, peer.String(), messageID); len(got) != 1 || got[0] != (reactionCount{Emoji: "❤", Count: 1, Mine: true}) {
		t.Fatalf("reactions after a heart = %+v", got)
	}

	// A new emoji replaces the account's reaction, on the source and here.
	if got := fixture.react(t, peer.String(), messageID, "👍"); got != "done" {
		t.Fatalf("replace = %s", got)
	}
	if sent := fixture.sentReactions(t); len(sent) != 2 || sent[1].GetText() != "👍" {
		t.Fatalf("the source got %+v", sent)
	}
	if got := fixture.reactions(t, peer.String(), messageID); len(got) != 1 || got[0].Emoji != "👍" || !got[0].Mine {
		t.Fatalf("reactions after replacing = %+v", got)
	}
	// The same emoji again sends nothing.
	before := fixture.server.sends()
	if got := fixture.react(t, peer.String(), messageID, "👍"); got != "done" || fixture.server.sends() != before {
		t.Fatalf("the same reaction again = %s and %d sends", got, fixture.server.sends()-before)
	}

	// Taking it back sends an empty reaction; with none left there is nothing to take back.
	if got := fixture.react(t, peer.String(), messageID, nil); got != "done" {
		t.Fatalf("take back = %s", got)
	}
	if sent := fixture.sentReactions(t); len(sent) != 3 || sent[2].GetText() != "" || sent[2].GetKey().GetID() != "3EB0HELLO2055550111" {
		t.Fatalf("the source got %+v", sent)
	}
	if got := fixture.reactions(t, peer.String(), messageID); len(got) != 0 {
		t.Fatalf("reactions after taking back = %+v", got)
	}
	before = fixture.server.sends()
	if got := fixture.react(t, peer.String(), messageID, nil); got != "refused" || fixture.server.sends() != before {
		t.Fatalf("taking back nothing = %s", got)
	}
}

func TestReactionsPeopleSendArriveThroughTheBridgeAndAreTakenBack(t *testing.T) {
	fixture := newChatFixture(t, "60123456912")
	peer := fixture.hearFromPeer(t, "2055550112")
	messageID := fixture.newestMessage(t, peer.String())
	// A reaction's key says whether its message is the reactor's own: a person reacting to a message
	// of theirs in a direct chat sets it, and the account reacting to the person's message does not.
	react := func(id string, from types.JID, text string, fromMe bool) {
		fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
			Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: peer, Sender: from, IsFromMe: fromMe},
				ID: types.MessageID(id), Timestamp: time.Now().Truncate(time.Second)},
			Message: &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{
				Key:  &waCommon.MessageKey{RemoteJID: proto.String(peer.String()), FromMe: proto.Bool(!fromMe), ID: proto.String("3EB0HELLO2055550112")},
				Text: proto.String(text), SenderTimestampMS: proto.Int64(time.Now().UnixMilli())}},
		})
	}
	wait := func(want []reactionCount) {
		eventually(t, "the reactions", func() ([]reactionCount, bool) {
			got := fixture.reactions(t, peer.String(), messageID)
			return got, len(got) == len(want) && (len(want) == 0 || got[0] == want[0])
		})
	}
	react("3EB0REACT1", peer, "😂", false)
	wait([]reactionCount{{Emoji: "😂", Count: 1}})
	// The person takes it back: an empty reaction.
	react("3EB0REACT2", peer, "", false)
	wait(nil)
	// The account's own reaction from another of its devices is the account's.
	react("3EB0REACT3", fixture.self, "🙏", true)
	wait([]reactionCount{{Emoji: "🙏", Count: 1, Mine: true}})
	// The app can take it back, and the source is told.
	if got := fixture.react(t, peer.String(), messageID, nil); got != "done" {
		t.Fatalf("taking back a reaction made elsewhere = %s", got)
	}
	if got := fixture.reactions(t, peer.String(), messageID); len(got) != 0 {
		t.Fatalf("reactions = %+v", got)
	}
	if sent := fixture.sentReactions(t); len(sent) != 1 || sent[0].GetText() != "" {
		t.Fatalf("the source was told %+v, want one taken-back reaction", sent)
	}
}

func TestReactingToAMessageThePhoneLacksOrWasRemovedIsRefusedBeforeTheSource(t *testing.T) {
	fixture := newChatFixture(t, "60123456913")
	peer := fixture.hearFromPeer(t, "2055550113")
	messageID := fixture.newestMessage(t, peer.String())
	before := fixture.server.sends()
	if got := fixture.react(t, peer.String(), "nobody:nothing:3EB0NONE", "👍"); got != "refused" {
		t.Fatalf("a message the phone lacks = %s", got)
	}
	// The account deleted the message for itself: its reactions are gone with it.
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.DeleteForMe{
		ChatJID: peer, SenderJID: peer, MessageID: "3EB0HELLO2055550113", Timestamp: time.Now()})
	fixture.waitFor(t, "the removal", `SELECT count(*) FROM local_message_removal`)
	if got := fixture.react(t, peer.String(), messageID, "👍"); got != "refused" {
		t.Fatalf("a removed message = %s", got)
	}
	// An account the policy holds back answers unavailable and sends nothing.
	fixture.runtime.policy.restrict(fixture.account, "checkpoint", time.Now().Add(time.Hour))
	if got := fixture.react(t, peer.String(), messageID, "👍"); got != "unavailable" {
		t.Fatalf("a held-back account = %s", got)
	}
	if fixture.server.sends() != before {
		t.Fatal("a refused or held-back reaction reached the source")
	}
}
