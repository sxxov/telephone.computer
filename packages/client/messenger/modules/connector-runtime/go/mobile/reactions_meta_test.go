package mobile

import (
	"testing"
	"time"

	"go.mau.fi/mautrix-meta/pkg/metaid"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"

	"telephone.computer/connector-runtime/localmatrix"
)

// Reactions on Messenger and Instagram (M14): the runtime hands each to the
// connector's own reaction handler, as a Matrix client's reaction would be. A
// stand-in client replaces only the call to Meta (as M15's does for a send), so
// what is pinned is the handler's input: the target message and the emoji.

func (sender *metaSender) reactionsOf(chat chatRef, messageID networkid.MessageID) []reactionCount {
	response := callNative[readReactionsResponse](sender.t, sender.runtime, "readReactions", nativeRequest(sender.t, sender.runtime,
		map[string]any{"chatKey": localmatrix.ChatKey(chat.Network, chat.AccountID, chat.ConversationID), "messageIds": []string{string(messageID)}}))
	if len(response.Messages) == 0 {
		return nil
	}
	return response.Messages[0].Reactions
}

func (sender *metaSender) tapReaction(t *testing.T, chat chatRef, messageID networkid.MessageID, emoji any) string {
	t.Helper()
	return callSend[reactToMessageResponse](t, sender.runtime, "reactToMessage",
		sendRequest(sender.runtime, chat, map[string]any{"messageId": string(messageID), "emoji": emoji})).Outcome
}

func TestMetaReactionsGoThroughTheConnectorsHandlerAndKeepTheAccountsOwn(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		messageID := sender.peerSays(chat, "mid.$peer1")
		eventually(t, "the peer's message", func() (bool, bool) {
			var count int
			if err := sender.runtime.db.QueryRow(`SELECT count(*) FROM local_event WHERE portal_id = ?`, chat.ConversationID).Scan(&count); err != nil {
				t.Fatal(err)
			}
			return true, count == 1
		})
		if got := sender.tapReaction(t, chat, messageID, "😀"); got != "done" {
			t.Fatalf("react = %s", got)
		}
		if got := sender.reacted(); len(got) != 1 || got[0] != (metaReaction{MessageID: messageID, Emoji: "😀"}) {
			t.Fatalf("the connector's handler was asked %+v", got)
		}
		if got := sender.reactionsOf(chat, messageID); len(got) != 1 || got[0] != (reactionCount{Emoji: "😀", Count: 1, Mine: true}) {
			t.Fatalf("reactions = %+v", got)
		}
		// Replacing and taking back, as one reaction per person.
		sender.tapReaction(t, chat, messageID, "🔥")
		if got := sender.reactionsOf(chat, messageID); len(got) != 1 || got[0].Emoji != "🔥" {
			t.Fatalf("reactions after replacing = %+v", got)
		}
		if got := sender.tapReaction(t, chat, messageID, nil); got != "done" || len(sender.reactionsOf(chat, messageID)) != 0 {
			t.Fatalf("taking back = %s", got)
		}
		if got := sender.reacted(); len(got) != 3 || got[2] != (metaReaction{MessageID: messageID}) {
			t.Fatalf("the connector's handler was asked %+v", got)
		}
		// With the account offline nothing is asked of Meta.
		sender.disconnect()
		if got := sender.tapReaction(t, chat, messageID, "😀"); got != "unavailable" || len(sender.reacted()) != 3 {
			t.Fatalf("a reaction while offline = %s", got)
		}
	})
}

func TestMetaReactionsOfOtherPeopleArriveAndLeaveThroughTheBridge(t *testing.T) {
	eachMetaSource(t, func(t *testing.T, sender *metaSender, chat chatRef) {
		messageID := sender.peerSays(chat, "mid.$peer2")
		key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(chat.AccountID)}
		peer := bridgev2.EventSender{Sender: metaid.MakeUserID(100000000002)}
		sender.login.QueueRemoteEvent(&simplevent.Reaction{
			EventMeta:     simplevent.EventMeta{Type: bridgev2.RemoteEventReaction, PortalKey: key, Sender: peer, Timestamp: time.Now()},
			TargetMessage: messageID, Emoji: "❤️",
		})
		eventually(t, "the peer's reaction", func() ([]reactionCount, bool) {
			got := sender.reactionsOf(chat, messageID)
			return got, len(got) == 1 && got[0].Count == 1 && !got[0].Mine
		})
		sender.login.QueueRemoteEvent(&simplevent.Reaction{
			EventMeta:     simplevent.EventMeta{Type: bridgev2.RemoteEventReactionRemove, PortalKey: key, Sender: peer, Timestamp: time.Now()},
			TargetMessage: messageID, Emoji: "❤️",
		})
		eventually(t, "the reaction taken back", func() ([]reactionCount, bool) {
			got := sender.reactionsOf(chat, messageID)
			return got, len(got) == 0
		})
	})
}
