package mobile

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
)

// listAllChats pages through the chat list as the app does.
func listAllChats(t *testing.T, runtime *Runtime) []chatSummary {
	t.Helper()
	var all []chatSummary
	var cursor any
	for {
		page := callNative[listChatsResponse](t, runtime, "listChats", nativeRequest(t, runtime, map[string]any{"limit": 100, "cursor": cursor}))
		all = append(all, page.Chats...)
		if page.NextCursor == nil {
			return all
		}
		cursor = *page.NextCursor
	}
}

// nextLoginStep reads the attempt's next step through the native call.
func nextLoginStep(t *testing.T, runtime *Runtime, attemptID string) loginStatus {
	t.Helper()
	encoded, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, attemptID)
	if err != nil {
		t.Fatalf("next login step: %v", err)
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(encoded), &status); err != nil {
		t.Fatal(err)
	}
	return status
}

// A person links WhatsApp by pairing code: the app asks for their number,
// shows the code, they type it under Linked devices, and the account is
// linked. Then the phone sends its first history in several payloads, and
// every conversation of it becomes a chat. The pinned connector runs against
// the fake phone end to end, over the same socket and media host as a real
// account; only the server is fake.
func TestWhatsAppPairsByCodeAndItsHistoryBecomesChats(t *testing.T) {
	server := startFakeWhatsApp(t)
	phone := newFakePhone("60123456890")
	server.setPhone(phone)
	t.Cleanup(server.routeWhatsApp())
	runtime := openWhatsAppSourceRuntime(t)
	runtime.whatsAppSource.Config.HistorySync.DispatchWait = 50 * time.Millisecond

	started, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatal(err)
	}
	var attempt loginStatus
	if err := json.Unmarshal([]byte(started), &attempt); err != nil {
		t.Fatal(err)
	}
	if step := nextLoginStep(t, runtime, attempt.AttemptID); step.Status != "phone_number_required" {
		t.Fatalf("first step = %+v", step)
	}
	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, attempt.AttemptID, "+60123456890"); err != nil {
		t.Fatal(err)
	}
	step := nextLoginStep(t, runtime, attempt.AttemptID)
	if step.Status != "pairing_code_ready" || step.PairingCode == "" {
		t.Fatalf("second step = %+v", step)
	}
	if err := phone.enterCode(step.PairingCode); err != nil {
		t.Fatal(err)
	}
	if step = nextLoginStep(t, runtime, attempt.AttemptID); step.Status != "linked" || step.AccountID != "60123456890" {
		t.Fatalf("third step = %+v", step)
	}
	if phone.paired() != 1 {
		t.Fatalf("the phone confirmed %d companions", phone.paired())
	}
	client := eventually(t, "the linked account's connection", func() (*wa.WhatsAppClient, bool) {
		linked, err := whatsAppClient(runtime)
		return linked, err == nil && linked.Client.IsLoggedIn()
	})

	plan := historyPlan{Conversations: 24, Messages: 900, Payloads: 3, Seed: 1}
	for payload := range plan.Payloads {
		if err := sendHistory(context.Background(), client, plan, payload, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	chats := eventually(t, "every conversation as a chat", func() ([]chatSummary, bool) {
		listed := listAllChats(t, runtime)
		return listed, len(listed) == plan.Conversations
	})
	var messages int
	for _, chat := range chats {
		page := callNative[readTimelineResponse](t, runtime, "readTimeline", nativeRequest(t, runtime, map[string]any{"chatKey": chat.ChatKey, "limit": 100}))
		messages += len(page.Events)
	}
	// Each chat's timeline page holds at most 100 of its messages.
	if want := plan.counts(); messages == 0 || messages > plan.Messages || len(want) != plan.Conversations {
		t.Fatalf("read %d messages of %d", messages, plan.Messages)
	}
}
