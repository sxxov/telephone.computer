//go:build fakeconnector

package fakeconnector

import (
	"context"
	"errors"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"
)

func TestFakeConnectorScriptIdsAreUniqueAndRepliesQuoteEarlierMessages(t *testing.T) {
	seen := map[string]bool{}
	var previousLast time.Time
	pairedAt := time.Date(2026, 10, 14, 9, 0, 0, 0, time.UTC)
	for chatIndex, item := range script {
		if seen[string(item.id)] {
			t.Fatalf("chat %s repeats", item.id)
		}
		seen[string(item.id)] = true
		// As on WhatsApp, only a group carries a name of its own.
		if item.direct == (item.name != "") {
			t.Fatalf("chat %s: direct %v with name %q", item.id, item.direct, item.name)
		}
		last := item.latest(pairedAt)
		if chatIndex > 0 && !last.Before(previousLast) {
			t.Fatalf("chat %s is not older than the one before it", item.id)
		}
		previousLast = last
		for index, entry := range item.lines {
			id := string(messageID(chatIndex+1, item, index+1, "15550100001"))
			if seen[id] {
				t.Fatalf("message id %s repeats", id)
			}
			seen[id] = true
			if entry.replyTo < 0 || entry.replyTo > index {
				t.Fatalf("%s message %d quotes %d", item.id, index+1, entry.replyTo)
			}
			if index > 0 && !item.late[index+1] && entry.minutesBefore >= item.lines[index-1].minutesBefore {
				t.Fatalf("%s message %d is not newer than the one before it", item.id, index+1)
			}
			if entry.from.id != me && entry.from.id != ownLID {
				if who, ok := scriptPerson(entry.from.id); !ok || who.name() == "" {
					t.Fatalf("%s message %d has an unknown sender", item.id, index+1)
				}
			}
		}
	}
}

func TestFakeConnectorPairingUsesWhatsAppStepsAndRefusesALocalNumber(t *testing.T) {
	network := New(0, time.Now)
	process, err := network.CreateLogin(context.Background(), nil, wa.LoginFlowIDPhone)
	if err != nil {
		t.Fatal(err)
	}
	step, err := process.Start(context.Background())
	if err != nil || step.StepID != wa.LoginStepIDPhoneNumber || step.UserInputParams.Fields[0].ID != "phone_number" {
		t.Fatalf("first step = %+v, %v", step, err)
	}
	input := process.(bridgev2.LoginProcessUserInput)
	if _, err := input.SubmitUserInput(context.Background(), map[string]string{"phone_number": "0123456789"}); !errors.Is(err, wa.ErrPhoneNumberIsNotInternational) {
		t.Fatalf("local number: %v", err)
	}
	step, err = input.SubmitUserInput(context.Background(), map[string]string{"phone_number": "+15550100001"})
	if err != nil || step.StepID != wa.LoginStepIDCode || step.DisplayAndWaitParams.Data != PairingCode {
		t.Fatalf("code step = %+v, %v", step, err)
	}
	if _, err := network.CreateLogin(context.Background(), nil, "qr"); err == nil {
		t.Fatal("a QR login was accepted")
	}
	if err := network.Deliver(Delivered{ConversationID: "209999999999@lid", Text: "hi"}); err == nil {
		t.Fatal("a send to a chat the script lacks was accepted")
	}
}

// The palette of a message's menu shows only for a chat whose source takes reactions: the fake source takes them,
// with any emoji, and keeps nothing but what the runtime records (UL-49).
func TestFakeConnectorTakesReactionsWithAnyEmoji(t *testing.T) {
	source := &client{login: &bridgev2.UserLogin{UserLogin: &database.UserLogin{ID: "15550100001"}}}
	features := source.GetCapabilities(context.Background(), nil)
	if !features.Reaction.Partial() || len(features.AllowedReactions) != 0 {
		t.Fatalf("reaction = %v, allowed = %v, want any emoji", features.Reaction, features.AllowedReactions)
	}
	var _ bridgev2.ReactionHandlingNetworkAPI = source
	content := &event.ReactionEventContent{RelatesTo: event.RelatesTo{Type: event.RelAnnotation, Key: "👍"}}
	pre, err := source.PreHandleMatrixReaction(context.Background(), &bridgev2.MatrixReaction{
		MatrixEventBase: bridgev2.MatrixEventBase[*event.ReactionEventContent]{Content: content},
	})
	if err != nil || pre.Emoji != "👍" || pre.SenderID != "15550100001" {
		t.Fatalf("pre = %+v, err = %v", pre, err)
	}
}
