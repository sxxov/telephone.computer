package mobile

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"telephone.computer/connector-runtime/localmatrix"
)

func sendTestChat(accountID, conversationID string) string {
	encoded, err := json.Marshal(chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: conversationID})
	if err != nil {
		panic(err)
	}
	return string(encoded)
}

func TestDecodeSendChatRejectsNoncanonicalAndInvalidUTF8(t *testing.T) {
	valid := sendTestChat("60123456811", "conversation")
	for _, encoded := range []string{
		strings.TrimSuffix(valid, "}") + `,"extra":true}`,
		strings.Replace(valid, `"accountId":"60123456811"`, `"accountId":null`, 1),
		string([]byte{0xff}),
		strings.Repeat(" ", 4097) + valid,
	} {
		if _, err := decodeSendChat(encoded); err == nil {
			t.Fatalf("invalid send chat accepted: %q", encoded)
		}
	}
	if _, err := decodeSendChat(valid); err != nil {
		t.Fatalf("valid send chat rejected: %v", err)
	}
}

func TestReadLocalSendStatusRequiresCurrentLinkedScope(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456811")
	chat := sendTestChat(string(login.ID), "conversation")
	if _, err := runtime.ReadLocalSendStatus("foreign", runtime.generation, chat, "command-absent"); err == nil {
		t.Fatal("foreign connection handle was accepted")
	}
	if _, err := runtime.ReadLocalSendStatus(runtime.connectionID, strings.Repeat("c", 48), chat, "command-absent"); err == nil {
		t.Fatal("stale generation was accepted")
	}
	if _, err := runtime.ReadLocalSendStatus(runtime.connectionID, runtime.generation, sendTestChat("unlinked-account", "conversation"), "command-absent"); err == nil {
		t.Fatal("unlinked account was accepted")
	}
	if _, err := runtime.ReadLocalSendStatus(runtime.connectionID, runtime.generation, chat, ""); err == nil {
		t.Fatal("invalid command identity was accepted")
	}
	encoded, err := runtime.ReadLocalSendStatus(runtime.connectionID, runtime.generation, chat, "command-absent")
	if err != nil {
		t.Fatal(err)
	}
	var status sendStatus
	if err := json.Unmarshal([]byte(encoded), &status); err != nil || status.Kind != "absent" || status.CommandID != "command-absent" || status.Record != nil {
		t.Fatalf("unexpected absent status %s, err=%v", encoded, err)
	}
}

func TestProjectSendKeepsProvisionalAndCanonicalBodiesDisjoint(t *testing.T) {
	runtime := &Runtime{network: "whatsapp", connectionID: strings.Repeat("a", 48), generation: strings.Repeat("b", 48)}
	command := localmatrix.SendCommand{
		Network: "whatsapp", AccountID: "60123456811", PortalID: "conversation",
		CommandID: "command-projection", Text: "synthetic provisional !bridge 中文",
		ReplyToMessageID: "reply-message",
	}
	record := localmatrix.SendOutboxRecord{Command: command, SourceTransactionID: "raw", EventID: "$event", Sequence: 1, Status: localmatrix.SendQueued}
	provisional := runtime.projectSend(localmatrix.SendView{Record: record, Disposition: "provisional"})
	if provisional.Display.Text == nil || *provisional.Display.Text != command.Text || provisional.Display.Event != nil || provisional.Display.Source != nil || provisional.Display.ReplyTo == nil {
		t.Fatalf("unexpected provisional projection: %+v", provisional.Display)
	}

	message := localmatrix.LocalMessage{InboundMessage: localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: command.AccountID, PortalID: command.PortalID,
		MessageID: "source-message", SenderID: command.AccountID, Text: "canonical source body 中文",
	}}
	canonical := runtime.projectSend(localmatrix.SendView{Record: record, Disposition: "canonical", Message: &message, CanReply: true})
	if canonical.Display.Text != nil || canonical.Display.Source != nil || canonical.Display.Event == nil || canonical.Display.Event.Text == nil || *canonical.Display.Event.Text != message.Text || canonical.Display.CanReply == nil || !*canonical.Display.CanReply {
		t.Fatalf("canonical projection leaked or lost its body: %+v", canonical.Display)
	}

	message.Removed = true
	message.Text = ""
	removed := runtime.projectSend(localmatrix.SendView{Record: record, Disposition: "removed", Message: &message})
	encoded, err := json.Marshal(removed)
	if err != nil {
		t.Fatal(err)
	}
	if removed.Display.Text != nil || removed.Display.Event != nil || removed.Display.CanReply != nil || removed.Display.Source == nil || strings.Contains(string(encoded), command.Text) || strings.Contains(string(encoded), "canonical source body") {
		t.Fatalf("removed projection exposed a body or restored provisional text: %s", encoded)
	}
}

func TestReadLocalSendStatusesBoundsLookaheadBytesAndCursorScope(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456812")
	chat := chatRef{Network: "whatsapp", AccountID: string(login.ID), ConversationID: "conversation"}
	encodedChat := sendTestChat(chat.AccountID, chat.ConversationID)
	for i := 0; i < 18; i++ {
		commandID := fmt.Sprintf("page-command-%02d", i)
		_, err := runtime.store.ClaimSend(context.Background(), localmatrix.SendCommand{
			Network: chat.Network, AccountID: chat.AccountID, PortalID: chat.ConversationID,
			CommandID: commandID, Text: "short body",
		}, "raw-"+commandID, "$"+commandID)
		if err != nil {
			t.Fatal(err)
		}
	}
	encoded, err := runtime.ReadLocalSendStatuses(runtime.connectionID, runtime.generation, encodedChat, "null", localmatrix.MaxSendPageRecords)
	if err != nil {
		t.Fatal(err)
	}
	var first sendPage
	if err := json.Unmarshal([]byte(encoded), &first); err != nil || len(first.Items) != localmatrix.MaxSendPageRecords || first.NextCursor == nil {
		t.Fatalf("first bounded page has %d items and cursor=%+v, err=%v", len(first.Items), first.NextCursor, err)
	}
	if len(encoded) > maxPageBytes {
		t.Fatalf("page exceeded byte cap: %d", len(encoded))
	}
	foreignCursor, _ := json.Marshal(sendCursor{Version: 1, ConnectionID: runtime.connectionID, Generation: runtime.generation, Chat: chatRef{Network: chat.Network, AccountID: chat.AccountID, ConversationID: "other"}, BeforeSequence: first.NextCursor.BeforeSequence})
	if _, err := runtime.ReadLocalSendStatuses(runtime.connectionID, runtime.generation, encodedChat, string(foreignCursor), localmatrix.MaxSendPageRecords); err == nil {
		t.Fatal("foreign chat cursor was accepted")
	}
	nextCursor, _ := json.Marshal(first.NextCursor)
	nextEncoded, err := runtime.ReadLocalSendStatuses(runtime.connectionID, runtime.generation, encodedChat, string(nextCursor), localmatrix.MaxSendPageRecords)
	if err != nil {
		t.Fatal(err)
	}
	var next sendPage
	if err := json.Unmarshal([]byte(nextEncoded), &next); err != nil || len(next.Items) != 2 || next.NextCursor != nil {
		t.Fatalf("second page has %d items and cursor=%+v, err=%v", len(next.Items), next.NextCursor, err)
	}
	if _, err := runtime.ReadLocalSendStatuses(runtime.connectionID, runtime.generation, encodedChat, "null", localmatrix.MaxSendPageRecords+1); err == nil {
		t.Fatal("oversized page request was accepted")
	}
}

func TestReadLocalSendStatusesCapsEncodedUTF8BytesWithoutTruncating(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456813")
	chat := sendTestChat(string(login.ID), "conversation")
	// JSON expands each U+0001 to six ASCII bytes. Each source body is within
	// the command limit, while a full page would exceed the 1 MB wire budget.
	body := strings.Repeat("\x01", localmatrix.MaxTextBytes-1) + "x"
	for i := 0; i < 7; i++ {
		commandID := fmt.Sprintf("escape-command-%02d", i)
		_, err := runtime.store.ClaimSend(context.Background(), localmatrix.SendCommand{
			Network: "whatsapp", AccountID: string(login.ID), PortalID: "conversation", CommandID: commandID, Text: body,
		}, "raw-"+commandID, "$"+commandID)
		if err != nil {
			t.Fatal(err)
		}
	}
	encoded, err := runtime.ReadLocalSendStatuses(runtime.connectionID, runtime.generation, chat, "null", localmatrix.MaxSendPageRecords)
	if err != nil {
		t.Fatal(err)
	}
	var page sendPage
	if err := json.Unmarshal([]byte(encoded), &page); err != nil || len(encoded) > maxPageBytes || len(page.Items) == 0 || page.NextCursor == nil {
		t.Fatalf("escaped UTF-8 page length=%d bytes items=%d cursor=%+v err=%v", len(encoded), len(page.Items), page.NextCursor, err)
	}
	for _, item := range page.Items {
		if item.Display.Text == nil || *item.Display.Text != body {
			t.Fatal("byte bounding truncated a source body")
		}
	}
}
