package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/connector-runtime/localmatrix"
)

// sendRequest is a send-family bridge request for chat on the runtime's
// current handle, with fields added or replaced by extra.
func sendRequest(runtime *Runtime, chat chatRef, extra map[string]any) string {
	request := map[string]any{
		"network": chat.Network, "connectionId": runtime.connectionID, "generation": runtime.generation,
		"accountId": chat.AccountID, "conversationId": chat.ConversationID,
	}
	for key, value := range extra {
		request[key] = value
	}
	encoded, err := json.Marshal(request)
	if err != nil {
		panic(err)
	}
	return string(encoded)
}

func callSend[T any](t *testing.T, runtime *Runtime, method, request string) T {
	t.Helper()
	encoded, err := runtime.Call(method, request)
	if err != nil {
		t.Fatalf("%s: %v", method, err)
	}
	var response T
	if err := json.Unmarshal([]byte(encoded), &response); err != nil {
		t.Fatalf("decode %s response %s: %v", method, encoded, err)
	}
	return response
}

func TestSendBridgeRejectsNoncanonicalRequestsBeforeTheRuntime(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	chat := chatRef{Network: "whatsapp", AccountID: "60123456811", ConversationID: "conversation"}
	valid := sendRequest(runtime, chat, map[string]any{"commandId": "command"})
	for _, request := range []string{
		strings.TrimSuffix(valid, "}") + `,"extra":true}`,
		strings.Replace(valid, `"accountId":"60123456811"`, `"accountId":null`, 1),
		string([]byte{0xff}),
		sendRequest(runtime, chat, map[string]any{"commandId": ""}),
		sendRequest(runtime, chat, map[string]any{"commandId": strings.Repeat("c", 257)}),
	} {
		if _, err := runtime.Call("readSendStatus", request); !errors.Is(err, errNativeRequest) {
			t.Fatalf("noncanonical request %q: err=%v", request, err)
		}
	}
	for _, request := range []string{
		sendRequest(runtime, chat, map[string]any{"commandId": "command", "text": ""}),
		sendRequest(runtime, chat, map[string]any{"commandId": "command", "text": "hi", "replyTo": map[string]any{"messageId": "m", "chat": chat}}),
	} {
		if _, err := runtime.Call("sendMessage", request); !errors.Is(err, errNativeRequest) {
			t.Fatalf("noncanonical send %q: err=%v", request, err)
		}
	}
	if _, err := runtime.Call("listSends", sendRequest(runtime, chat, map[string]any{"limit": nativeSendPageMax + 1})); !errors.Is(err, errNativeRequest) {
		t.Fatalf("oversized send page: err=%v", err)
	}
	if nativeSendPageMax != localmatrix.MaxSendPageRecords {
		t.Fatalf("contract send page %d differs from the outbox page %d", nativeSendPageMax, localmatrix.MaxSendPageRecords)
	}
}

func TestReadSendStatusRequiresCurrentLinkedScope(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456811")
	chat := chatRef{Network: "whatsapp", AccountID: string(login.ID), ConversationID: "conversation"}
	absent := map[string]any{"commandId": "command-absent"}
	for name, request := range map[string]string{
		"foreign connection": sendRequest(runtime, chat, map[string]any{"commandId": "command-absent", "connectionId": "foreign"}),
		"stale generation":   sendRequest(runtime, chat, map[string]any{"commandId": "command-absent", "generation": strings.Repeat("c", 48)}),
		"unlinked account":   sendRequest(runtime, chatRef{Network: "whatsapp", AccountID: "unlinked-account", ConversationID: "conversation"}, absent),
	} {
		if _, err := runtime.Call("readSendStatus", request); err == nil {
			t.Fatalf("%s was accepted", name)
		}
	}
	status := callSend[readSendStatusResponse](t, runtime, "readSendStatus", sendRequest(runtime, chat, absent))
	if status.CommandID != "command-absent" || status.Record != nil {
		t.Fatalf("unexpected absent status %+v", status)
	}
}

func TestSendRecordKeepsProvisionalAndCanonicalBodiesDisjoint(t *testing.T) {
	part := "part"
	command := localmatrix.SendCommand{
		Network: "whatsapp", AccountID: "60123456811", PortalID: "conversation",
		CommandID: "command-projection", Text: "provisional !bridge 中文",
		ReplyToMessageID: "reply-message", ReplyToPartID: &part,
	}
	record := localmatrix.SendOutboxRecord{Command: command, SourceTransactionID: "raw", EventID: "$event", Sequence: 1, CreatedAt: "2026-10-13T00:00:00Z", Status: localmatrix.SendQueued}
	provisional := nativeSendRecord(localmatrix.SendView{Record: record, Disposition: "provisional"})
	if provisional.Text == nil || *provisional.Text != command.Text || provisional.Echo != nil || provisional.Removed ||
		provisional.ReplyTo == nil || provisional.ReplyTo.MessageID != "reply-message" || provisional.ReplyTo.PartID == nil || *provisional.ReplyTo.PartID != part {
		t.Fatalf("unexpected provisional projection: %+v", provisional)
	}

	message := localmatrix.LocalMessage{InboundMessage: localmatrix.InboundMessage{
		Network: "whatsapp", AccountID: command.AccountID, PortalID: command.PortalID,
		MessageID: "source-message", SenderID: command.AccountID, Text: "canonical source body 中文",
	}}
	canonical := nativeSendRecord(localmatrix.SendView{Record: record, Disposition: "canonical", Message: &message, CanReply: true})
	if canonical.Text != nil || canonical.ReplyTo != nil || canonical.Removed || canonical.Echo == nil || canonical.Echo.MessageID != "source-message" {
		t.Fatalf("canonical projection leaked or lost its echo: %+v", canonical)
	}

	message.Removed = true
	message.Text = ""
	removed := nativeSendRecord(localmatrix.SendView{Record: record, Disposition: "removed", Message: &message})
	encoded, err := json.Marshal(removed)
	if err != nil {
		t.Fatal(err)
	}
	if removed.Text != nil || !removed.Removed || removed.Echo == nil || strings.Contains(string(encoded), command.Text) || strings.Contains(string(encoded), "canonical source body") {
		t.Fatalf("removed projection exposed a body or restored provisional text: %s", encoded)
	}
	if !validateSendRecord(provisional) || !validateSendRecord(canonical) || !validateSendRecord(removed) {
		t.Fatal("a projection fails the bridge contract")
	}
}

func claimPageSends(t *testing.T, runtime *Runtime, chat chatRef, prefix, body string, count int) {
	t.Helper()
	for i := 0; i < count; i++ {
		commandID := fmt.Sprintf("%s-%02d", prefix, i)
		_, err := runtime.store.ClaimSend(context.Background(), localmatrix.SendCommand{
			Network: chat.Network, AccountID: chat.AccountID, PortalID: chat.ConversationID,
			CommandID: commandID, Text: body,
		}, "raw-"+commandID, "$"+commandID)
		if err != nil {
			t.Fatal(err)
		}
	}
}

func TestListSendsPagesNewestFirstWithinTheChat(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456812")
	chat := chatRef{Network: "whatsapp", AccountID: string(login.ID), ConversationID: "conversation"}
	claimPageSends(t, runtime, chat, "page-command", "short body", 18)
	other := chatRef{Network: chat.Network, AccountID: chat.AccountID, ConversationID: "other"}
	claimPageSends(t, runtime, other, "other-command", "other body", 2)

	first := callSend[listSendsResponse](t, runtime, "listSends", sendRequest(runtime, chat, map[string]any{"limit": nativeSendPageMax}))
	if len(first.Records) != nativeSendPageMax || first.NextBeforeSeq == nil || first.Records[0].CommandID != "page-command-17" {
		t.Fatalf("first page: %d records, next=%v", len(first.Records), first.NextBeforeSeq)
	}
	next := callSend[listSendsResponse](t, runtime, "listSends", sendRequest(runtime, chat, map[string]any{"limit": nativeSendPageMax, "beforeSeq": *first.NextBeforeSeq}))
	if len(next.Records) != 2 || next.NextBeforeSeq != nil || next.Records[1].CommandID != "page-command-00" {
		t.Fatalf("second page: %+v", next)
	}
	for _, record := range append(first.Records, next.Records...) {
		if !strings.HasPrefix(record.CommandID, "page-command-") {
			t.Fatalf("another chat's send was listed: %s", record.CommandID)
		}
	}
}

func TestListSendsCapsEncodedUTF8BytesWithoutTruncating(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	login := loadOfflineWhatsAppLogin(t, runtime, "60123456813")
	chat := chatRef{Network: "whatsapp", AccountID: string(login.ID), ConversationID: "conversation"}
	// JSON expands each U+0001 to six ASCII bytes. Each source body is within
	// the command limit, while a full page would exceed the 1 MB wire budget.
	body := strings.Repeat("\x01", localmatrix.MaxTextBytes-1) + "x"
	claimPageSends(t, runtime, chat, "escape-command", body, 7)
	encoded, err := runtime.Call("listSends", sendRequest(runtime, chat, map[string]any{"limit": nativeSendPageMax}))
	if err != nil {
		t.Fatal(err)
	}
	var page listSendsResponse
	if err := json.Unmarshal([]byte(encoded), &page); err != nil || len(encoded) > maxPageBytes || len(page.Records) == 0 || page.NextBeforeSeq == nil {
		t.Fatalf("escaped UTF-8 page length=%d bytes records=%d next=%v err=%v", len(encoded), len(page.Records), page.NextBeforeSeq, err)
	}
	for _, record := range page.Records {
		if record.Text == nil || *record.Text != body {
			t.Fatal("byte bounding truncated a source body")
		}
	}
}

// seedSendPortal links accountID with a lineage and an ordinary group portal,
// as a paired phone has them, and returns the chat and its link epoch. The
// source client stays offline.
func seedSendPortal(t *testing.T, runtime *Runtime, accountID string) (chatRef, string) {
	t.Helper()
	ctx := context.Background()
	loadOfflineWhatsAppLogin(t, runtime, accountID)
	epoch, err := runtime.store.RecordFirstWhatsAppLineage(ctx, localmatrix.WhatsAppBridgeID, accountID, "send-"+accountID)
	if err != nil {
		t.Fatal(err)
	}
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: types.NewJID("120363412345678941", types.GroupServer).String()}
	key := networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(accountID)}
	if err := runtime.bridge.DB.Portal.Insert(ctx, &database.Portal{BridgeID: runtime.bridge.ID, PortalKey: key,
		MXID: runtime.bridge.Matrix.GenerateDeterministicRoomID(key), RoomType: database.RoomTypeDefault,
		Metadata: runtime.bridge.Network.GetDBMetaTypes().Portal()}); err != nil {
		t.Fatal(err)
	}
	return chat, epoch
}

func TestSendMessageWhileTheSourceIsOfflineSavesNothingSoTheCommandCanWait(t *testing.T) {
	runtime := openWhatsAppSourceRuntime(t)
	chat, _ := seedSendPortal(t, runtime, "60123456814")
	request := sendRequest(runtime, chat, map[string]any{"commandId": "command-offline", "text": "send when connected"})
	sent := callSend[sendMessageResponse](t, runtime, "sendMessage", request)
	if sent.Outcome != "unavailable" || sent.Record != nil {
		t.Fatalf("offline send: %+v", sent)
	}
	status := callSend[readSendStatusResponse](t, runtime, "readSendStatus", sendRequest(runtime, chat, map[string]any{"commandId": "command-offline"}))
	if status.Record != nil {
		t.Fatalf("an unavailable send was saved: %+v", status.Record)
	}
	stale := sendRequest(runtime, chat, map[string]any{"commandId": "command-offline", "text": "send when connected", "generation": strings.Repeat("c", 48)})
	if _, err := runtime.Call("sendMessage", stale); err == nil || errors.Is(err, errSendUnavailable) {
		t.Fatalf("a stale handle was not refused as stale: %v", err)
	}
}
