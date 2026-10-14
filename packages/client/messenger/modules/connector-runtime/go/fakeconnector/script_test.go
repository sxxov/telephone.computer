//go:build fakeconnector

package fakeconnector

import (
	"context"
	"errors"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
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
		last := item.lines[len(item.lines)-1].at(pairedAt)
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
			if index > 0 && entry.minutesBefore >= item.lines[index-1].minutesBefore {
				t.Fatalf("%s message %d is not newer than the one before it", item.id, index+1)
			}
			if entry.from.id != me {
				if who, ok := scriptPerson(entry.from.id); !ok || (who.name == "" && who.phone == "") {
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
