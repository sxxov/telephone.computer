//go:build fakeconnector

package mobile

import (
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/connector-runtime/localmatrix"
)

// Reacting in the scripted chats of an end-to-end build: the fake source takes a reaction like it takes a send, and
// the account's reaction reads back (the conversation's long-press palette is captured on a message that has one).

func TestFakeConnectorTakesAReactionReplacesItAndTakesItBack(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	falcon := listFakeChats(t, runtime)[0]
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: falcon.ConversationID}
	var messageID string
	for _, event := range readFakeTimeline(t, runtime, falcon.ChatKey) {
		if event.Text == "OK, I will update the project timeline today" {
			messageID = event.MessageID
		}
	}
	if messageID == "" {
		t.Fatal("the scripted message is not in the timeline")
	}
	react := func(emoji any) string {
		t.Helper()
		return callSend[reactToMessageResponse](t, runtime, "reactToMessage",
			sendRequest(runtime, chat, map[string]any{"messageId": messageID, "emoji": emoji})).Outcome
	}
	reactions := func() []reactionCount {
		t.Helper()
		response := callNative[readReactionsResponse](t, runtime, "readReactions", nativeRequest(t, runtime,
			map[string]any{"chatKey": localmatrix.ChatKey("whatsapp", accountID, falcon.ConversationID), "messageIds": []string{messageID}}))
		if len(response.Messages) == 0 {
			return nil
		}
		return response.Messages[0].Reactions
	}

	if got := react("👍"); got != "done" {
		t.Fatalf("react = %s, want done", got)
	}
	if got := reactions(); len(got) != 1 || got[0] != (reactionCount{Emoji: "👍", Count: 1, Mine: true}) {
		t.Fatalf("reactions after a thumbs up = %+v", got)
	}
	// One reaction per person: a new emoji replaces the account's.
	if got := react("🙏"); got != "done" {
		t.Fatalf("replace = %s, want done", got)
	}
	if got := reactions(); len(got) != 1 || got[0].Emoji != "🙏" || !got[0].Mine {
		t.Fatalf("reactions after replacing = %+v", got)
	}
	// Taking it back leaves none; with none left there is nothing to take back.
	if got := react(nil); got != "done" {
		t.Fatalf("take back = %s, want done", got)
	}
	if got := reactions(); len(got) != 0 {
		t.Fatalf("reactions after taking back = %+v", got)
	}
	if got := react(nil); got != "refused" {
		t.Fatalf("taking back nothing = %s, want refused", got)
	}
}

// The scripted source has no WhatsApp client to leave a group or link one with: those actions are refused, not unavailable.
func TestFakeConnectorRefusesTheActionsOnlyWhatsAppTakes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	falcon := listFakeChats(t, runtime)[0]
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: falcon.ConversationID}
	if got := callSend[leaveChatResponse](t, runtime, "leaveChat", sendRequest(runtime, chat, nil)).Outcome; got != "refused" {
		t.Fatalf("leave = %s, want refused", got)
	}
	if got := callSend[readInviteLinkResponse](t, runtime, "readInviteLink", sendRequest(runtime, chat, nil)).Outcome; got != "refused" {
		t.Fatalf("invite link = %s, want refused", got)
	}
}
