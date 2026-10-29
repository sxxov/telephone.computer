//go:build fakeconnector

package mobile

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"

	"telephone.computer/connector-runtime/fakeconnector"
)

// These run only in end-to-end builds, where Open pairs WhatsApp with the scripted source; every other test in the
// package runs under that build too, on the real sources (openSource): go test -tags "sqlite_fts5 fakeconnector" ./mobile

func openFakeRuntime(t *testing.T, path string) (*Runtime, *fakeconnector.Network) {
	t.Helper()
	runtime, err := Open("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = runtime.Close() })
	// These tests are about the fake source, not the send spacing (send_gate.go).
	runtime.gate.spacing = 0
	fake, ok := runtime.bridge.Network.(*fakeconnector.Network)
	if !ok {
		t.Fatalf("WhatsApp source = %T, want the fake", runtime.bridge.Network)
	}
	return runtime, fake
}

// nextLoginStep is whatsapp_pairing_test.go's, which every build of the package's tests holds.

// pairFake pairs as the app does and waits until the script is in the store.
// The fake phone accepts the code only after the test has seen it: a login
// reports its latest step, so a code accepted at once could be skipped.
func pairFake(t *testing.T, runtime *Runtime, fake *fakeconnector.Network) string {
	t.Helper()
	accept := make(chan time.Time)
	fake.After = func(time.Duration) <-chan time.Time { return accept }
	encoded, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatal(err)
	}
	var started loginStatus
	if err := json.Unmarshal([]byte(encoded), &started); err != nil {
		t.Fatal(err)
	}
	if status := nextLoginStep(t, runtime, started.AttemptID); status.Status != "phone_number_required" {
		t.Fatalf("first step = %+v", status)
	}
	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, started.AttemptID, "+15550100001"); err != nil {
		t.Fatal(err)
	}
	if status := nextLoginStep(t, runtime, started.AttemptID); status.Status != "pairing_code_ready" || status.PairingCode != fakeconnector.PairingCode {
		t.Fatalf("code step = %+v", status)
	}
	close(accept)
	linked := nextLoginStep(t, runtime, started.AttemptID)
	if linked.Status != "linked" || linked.AccountID != "15550100001" {
		t.Fatalf("final step = %+v", linked)
	}
	awaitReplay(t, runtime, linked.AccountID)
	return linked.AccountID
}

func awaitReplay(t *testing.T, runtime *Runtime, accountID string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	login := runtime.bridge.GetCachedUserLoginByID(networkid.UserLoginID(accountID))
	if login == nil {
		t.Fatalf("fake login %s not restored", accountID)
	}
	replayer, ok := login.Client.(interface{ Replayed(context.Context) error })
	if !ok {
		t.Fatalf("fake login client = %T", login.Client)
	}
	if err := replayer.Replayed(ctx); err != nil {
		t.Fatal(err)
	}
}

func listFakeChats(t *testing.T, runtime *Runtime) []chatSummary {
	t.Helper()
	request, _ := json.Marshal(listChatsRequest{ConnectionID: runtime.connectionID, Generation: runtime.generation, Network: "whatsapp", Limit: 50})
	return callSend[listChatsResponse](t, runtime, "listChats", string(request)).Chats
}

func readFakeTimeline(t *testing.T, runtime *Runtime, chatKey string) []timelineEvent {
	t.Helper()
	request, _ := json.Marshal(readTimelineRequest{ConnectionID: runtime.connectionID, Generation: runtime.generation, Network: "whatsapp", ChatKey: chatKey, Limit: 50})
	return callSend[readTimelineResponse](t, runtime, "readTimeline", string(request)).Events
}

func TestFakeConnectorPairsAndServesTheScriptedChats(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	chats := listFakeChats(t, runtime)
	// Direct chats have no name of their own, as on WhatsApp: the read model
	// titles them by the other person, named the way WhatsApp names them.
	want := []string{"Project Falcon", "Aisha Rahman", "Mum", "Badminton Club", "+1 555-010-0006 ~Ben"}
	if len(chats) != len(want) {
		t.Fatalf("chats = %d, want %d", len(chats), len(want))
	}
	for index, title := range want {
		if chats[index].Title == nil || *chats[index].Title != title || chats[index].AccountID != accountID {
			t.Fatalf("chat %d = %+v, want %q", index, chats[index], title)
		}
	}
	if note := chats[4].TitleNote; note == nil || *note != "~Ben" {
		t.Fatalf("Ben's chat title note = %v", note)
	}
	// What the bridge's rooms say (M13): groups are not "dm" portals, their
	// people are the joined members, the user included, and their newest
	// message's sender is labelled less the lighter note (Badminton Club's
	// newest message is the user's own, so it has none). Direct chats have
	// neither a member count nor a sender prefix.
	for index, want := range []struct {
		kind    string
		members int64
		sender  string
	}{
		{"group", 4, "+1 555-010-0006"}, {"direct", 0, ""}, {"direct", 0, ""}, {"group", 3, ""}, {"direct", 0, ""},
	} {
		chat := chats[index]
		sender := ""
		if chat.LastSender != nil {
			sender = *chat.LastSender
		}
		var members int64
		if chat.MemberCount != nil {
			members = *chat.MemberCount
		}
		if chat.Kind != want.kind || members != want.members || sender != want.sender || chat.Muted {
			t.Errorf("chat %d (%s): kind=%s members=%d sender=%q muted=%v, want %s, %d, %q, not muted",
				index, *chat.Title, chat.Kind, members, sender, chat.Muted, want.kind, want.members, want.sender)
		}
	}
	for _, chat := range append(chats[1:3:3], chats[4]) {
		portal, err := runtime.bridge.GetExistingPortalByKey(context.Background(),
			networkid.PortalKey{ID: networkid.PortalID(chat.ConversationID), Receiver: networkid.UserLoginID(accountID)})
		if err != nil || portal == nil || portal.Name != "" || portal.NameIsCustom || portal.OtherUserID == "" {
			t.Fatalf("direct chat %s portal = %+v, %v", chat.ConversationID, portal, err)
		}
	}
	// The timeline's senders, with WhatsApp's names kept apart (C122): a
	// saved contact, a person known by number and push name, and one whose
	// number is hidden.
	request, _ := json.Marshal(getProfilesRequest{ConnectionID: runtime.connectionID, Generation: runtime.generation,
		Network: "whatsapp", Refs: []string{"lid-201000000001", "lid-201000000002", "lid-201000000003"}})
	people := callSend[getProfilesResponse](t, runtime, "getProfiles", string(request)).Profiles
	if len(people) != 3 || people[0].Name == nil || *people[0].Name != "Aisha Rahman" ||
		people[1].Name != nil || people[1].PushName == nil || *people[1].PushName != "Ben" || people[1].Phone == nil ||
		*people[1].Phone != "+1 555-010-0006" || people[2].PushName == nil || *people[2].PushName != "Mei" || people[2].Phone != nil {
		t.Fatalf("profiles = %+v", people)
	}
	// Newest first: the Malay question, the Chinese one, the reply, its question.
	events := readFakeTimeline(t, runtime, chats[0].ChatKey)
	if len(events) != 7 || events[3].Text != "Who can send the lychee deck to the client before 3pm?" {
		t.Fatalf("Project Falcon timeline = %+v", events)
	}
	if reply := events[2].ReplyTo; reply == nil || reply.MessageID != events[3].MessageID {
		t.Fatalf("the reply does not link its question: %+v", events[2])
	}
	if events[4].SenderID != accountID || events[3].SenderID != "lid-201000000002" {
		t.Fatalf("senders = %q, %q", events[4].SenderID, events[3].SenderID)
	}
	search, _ := json.Marshal(searchMessagesRequest{ConnectionID: runtime.connectionID, Generation: runtime.generation, Network: "whatsapp", Query: "lychee"})
	found := callSend[searchMessagesResponse](t, runtime, "searchMessages", string(search))
	if len(found.Matches) != 1 || found.Matches[0].ChatKey != chats[0].ChatKey {
		t.Fatalf("search lychee = %+v", found)
	}
}

func TestFakeConnectorSendsOncePerCommandAndRestoresWithoutDuplicates(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	chats := listFakeChats(t, runtime)
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: chats[1].ConversationID}
	request := sendRequest(runtime, chat, map[string]any{"commandId": "command-fake", "text": "Booked for 12:30"})
	for range 2 {
		sent := callSend[sendMessageResponse](t, runtime, "sendMessage", request)
		if sent.Outcome != "saved" || sent.Record == nil || sent.Record.Status != "source_confirmed" ||
			sent.Record.Text == nil || *sent.Record.Text != "Booked for 12:30" {
			t.Fatalf("send = %+v", sent)
		}
	}
	if delivered := fake.Delivered(); len(delivered) != 1 || delivered[0].Text != "Booked for 12:30" || delivered[0].ConversationID != chat.ConversationID {
		t.Fatalf("delivered = %+v", delivered)
	}
	unknown := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: "209999999999@lid"}
	if refused := callSend[sendMessageResponse](t, runtime, "sendMessage", sendRequest(runtime, unknown, map[string]any{"commandId": "command-unknown", "text": "hi"})); refused.Outcome != "refused" {
		t.Fatalf("send to a chat the source lacks = %+v", refused)
	}
	before := len(readFakeTimeline(t, runtime, chats[0].ChatKey))
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, _ := openFakeRuntime(t, path)
	awaitReplay(t, reopened, accountID)
	if after := len(readFakeTimeline(t, reopened, listFakeChats(t, reopened)[0].ChatKey)); after != before {
		t.Fatalf("reconnect changed the timeline: %d events, was %d", after, before)
	}
}

func TestFakeConnectorSendsAnAttachmentAndALocationOncePerCommand(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	chats := listFakeChats(t, runtime)
	chat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: chats[1].ConversationID}
	photo := filepath.Join(t.TempDir(), "lunch.jpg")
	if err := os.WriteFile(photo, []byte("\xff\xd8\xff\xe0 not a real picture"), 0600); err != nil {
		t.Fatal(err)
	}
	photoRequest := sendRequest(runtime, chat, map[string]any{"commandId": "command-photo", "caption": "Lunch",
		"file": map[string]any{"kind": "image", "uri": "file://" + photo, "name": "lunch.jpg", "mime": "image/jpeg"}})
	placeRequest := sendRequest(runtime, chat, map[string]any{"commandId": "command-place",
		"location": map[string]any{"latitudeE6": 3139000, "longitudeE6": 101686900}})
	for _, request := range []string{photoRequest, placeRequest, photoRequest} {
		sent := callSend[sendAttachmentResponse](t, runtime, "sendAttachment", request)
		if sent.Outcome != "saved" || sent.Record == nil || sent.Record.Status != "source_confirmed" || sent.Record.Attachment == nil {
			t.Fatalf("send = %+v", sent)
		}
	}
	delivered := fake.Delivered()
	if len(delivered) != 2 || delivered[0].Kind != "image" || delivered[0].FileName != "lunch.jpg" || delivered[0].Text != "Lunch" ||
		delivered[1].Kind != "location" || delivered[1].ConversationID != chat.ConversationID {
		t.Fatalf("delivered = %+v", delivered)
	}
	// A file that is not there is refused before anything is saved.
	refused := callSend[sendAttachmentResponse](t, runtime, "sendAttachment", sendRequest(runtime, chat, map[string]any{"commandId": "command-gone",
		"file": map[string]any{"kind": "file", "uri": "file:///no/such/file", "name": "gone.txt"}}))
	if refused.Outcome != "refused" {
		t.Fatalf("a missing file = %+v", refused)
	}
}

func TestFakeConnectorPushPassShowsEachArrivalOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	pairFake(t, runtime, fake)
	armed, err := runtime.NotificationCursor()
	if err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	first := runPushPass(t, runtime, armed, 20_000)
	elapsed := time.Since(started)
	if !first.CaughtUp || first.More || len(first.Chats) != 1 || first.Chats[0].Title != "Aisha Rahman" || first.Chats[0].Group ||
		len(first.Chats[0].Lines) != 1 || first.Chats[0].Lines[0].Text != fakeconnector.ArrivalText || first.Chats[0].Lines[0].Sender != "Aisha Rahman" {
		t.Fatalf("first pass = %+v", first)
	}
	t.Logf("push pass with one arrival took %v", elapsed)
	second := runPushPass(t, runtime, first.Cursor, 20_000)
	if len(second.Chats) != 1 || len(second.Chats[0].Lines) != 1 || second.Cursor == first.Cursor {
		t.Fatalf("second pass shows only the second arrival: %+v", second)
	}
	for _, request := range [][2]any{{"x", 1000}, {"01", 1000}, {first.Cursor, 0}, {first.Cursor, 60_000}} {
		if _, err := runtime.TakePushNotifications(request[0].(string), request[1].(int)); err != errNativeRequest {
			t.Fatalf("pass %v: %v", request, err)
		}
	}
	// The fake source's server keeps the endpoint, as WhatsApp's would.
	registered := make(chan string, 1)
	source := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		var body struct{ AccountID, Endpoint string }
		if err := json.NewDecoder(request.Body).Decode(&body); err != nil || body.AccountID == "" {
			writer.WriteHeader(http.StatusBadRequest)
			return
		}
		registered <- body.Endpoint
		writer.WriteHeader(http.StatusNoContent)
	}))
	defer source.Close()
	previous := fakeconnector.SourcePushURL
	fakeconnector.SourcePushURL = source.URL + "/registrations"
	defer func() { fakeconnector.SourcePushURL = previous }()
	endpoint := "https://relay.example.test/push/token"
	register, _ := json.Marshal(registerSourcePushRequest{Network: "whatsapp", ConnectionID: runtime.connectionID,
		Generation: runtime.generation, Endpoint: endpoint})
	if got := callSend[registerSourcePushResponse](t, runtime, "registerSourcePush", string(register)); got.Registered != 1 || got.Unsupported != 0 {
		t.Fatalf("the fake source takes web push: %+v", got)
	}
	if got := <-registered; got != endpoint {
		t.Fatalf("the fake source kept %q", got)
	}
	if err := runtime.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.TakePushNotifications("", 1000); err == nil {
		t.Fatal("a closed runtime ran a pass")
	}
}

func TestFakeConnectorAnswersATaggedSendOnTheOpenConnection(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	armed, err := runtime.NotificationCursor()
	if err != nil {
		t.Fatal(err)
	}
	replied := make(chan error, 2)
	fake.Replied = func(err error) { replied <- err }
	now := make(chan time.Time)
	delays := make(chan time.Duration, 4)
	fake.ReplyAfter = func(delay time.Duration) <-chan time.Time {
		delays <- delay
		return now
	}
	chats := listFakeChats(t, runtime)
	aishaChat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: chats[1].ConversationID}
	send := func(command, text string) {
		sent := callSend[sendMessageResponse](t, runtime, "sendMessage",
			sendRequest(runtime, aishaChat, map[string]any{"commandId": command, "text": text}))
		if sent.Outcome != "saved" {
			t.Fatalf("send %q = %+v", text, sent)
		}
	}
	send("command-plain", "See you at 12:30")
	send("command-tagged", "Are we still on? "+fakeconnector.ReplyTag)
	if delay := <-delays; delay != fakeconnector.ReplyDelay {
		t.Fatalf("a bare tag waits %v, want %v", delay, fakeconnector.ReplyDelay)
	}
	// Only the tagged send is answered, after its delay.
	close(now)
	select {
	case err := <-replied:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the tagged send was not answered")
	}
	select {
	case err := <-replied:
		t.Fatalf("an untagged send was answered: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	encoded, err := runtime.ReadNewNotifications(armed)
	live := decodeBatch(t, encoded, err)
	if len(live.Chats) != 1 || live.Chats[0].Title != "Aisha Rahman" || len(live.Chats[0].Lines) != 1 ||
		live.Chats[0].Lines[0].Text != fakeconnector.ReplyText || live.Chats[0].Lines[0].Sender != "Aisha Rahman" {
		t.Fatalf("live pass after the reply = %+v", live)
	}
}

func TestFakeConnectorMutesAChatAndLogsOutOnTaggedSends(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	armed, err := runtime.NotificationCursor()
	if err != nil {
		t.Fatal(err)
	}
	replied := make(chan error, 4)
	fake.Replied = func(err error) { replied <- err }
	delays := make(chan time.Duration, 4)
	fake.ReplyAfter = func(delay time.Duration) <-chan time.Time {
		delays <- delay
		now := make(chan time.Time)
		close(now)
		return now
	}
	chats := listFakeChats(t, runtime)
	aishaChat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: chats[1].ConversationID}
	mumChat := chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: chats[2].ConversationID}
	answered := func(chat chatRef, command, text string) {
		t.Helper()
		sent := callSend[sendMessageResponse](t, runtime, "sendMessage",
			sendRequest(runtime, chat, map[string]any{"commandId": command, "text": text}))
		if sent.Outcome != "saved" {
			t.Fatalf("send %q = %+v", text, sent)
		}
		select {
		case err := <-replied:
			if err != nil {
				t.Fatal(err)
			}
		case <-time.After(10 * time.Second):
			t.Fatalf("%q was not answered", text)
		}
	}
	// An arrival in Aisha's chat notifies until the source mutes the chat; then only Mum's reply does.
	if err := fake.Arrive(context.Background()); err != nil {
		t.Fatal(err)
	}
	encoded, err := runtime.ReadNewNotifications(armed)
	first := decodeBatch(t, encoded, err)
	if len(first.Chats) != 1 || first.Chats[0].Title != "Aisha Rahman" {
		t.Fatalf("notified chats before the mute = %+v, want Aisha's", first.Chats)
	}
	answered(aishaChat, "command-mute", "Not now "+fakeconnector.MuteTag+"15")
	if delay := <-delays; delay != 15*time.Second {
		t.Fatalf("%s15 waits %v, want 15s", fakeconnector.MuteTag, delay)
	}
	if err := fake.Arrive(context.Background()); err != nil {
		t.Fatal(err)
	}
	answered(mumChat, "command-reply", "Dinner? "+fakeconnector.ReplyTag)
	encoded, err = runtime.ReadNewNotifications(first.Cursor)
	live := decodeBatch(t, encoded, err)
	if len(live.Chats) != 1 || live.Chats[0].Title != "Mum" {
		t.Fatalf("notified chats after muting Aisha's = %+v, want only Mum's", live.Chats)
	}
	// The source logs the account out: it is gone, and an arrival has nobody to reach.
	answered(mumChat, "command-logout", "Bye "+fakeconnector.LogoutTag)
	if err := fake.Arrive(context.Background()); err != nil {
		t.Fatal(err)
	}
	if logins := runtime.bridge.GetAllCachedUserLogins(); len(logins) != 0 {
		t.Fatalf("%d logins left after the source logged out", len(logins))
	}
}

// The scripted source shows the cases a real WhatsApp account has (C150): a message the user sent from their phone under
// a hidden id of their own, delivered and read receipts for their messages, an incoming reply with its quote, and a
// message the source hands over late that is older than the ones before it.
func TestFakeConnectorShowsOwnMessagesFromThePhoneReceiptsRepliesAndLateHistory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, fake := openFakeRuntime(t, path)
	accountID := pairFake(t, runtime, fake)
	chats := map[string]chatSummary{}
	for _, chat := range listFakeChats(t, runtime) {
		chats[chat.ConversationID] = chat
	}
	timeline := func(conversation string) []timelineEvent {
		return readFakeTimeline(t, runtime, chats[conversation].ChatKey)
	}
	status := func(event timelineEvent) string {
		if event.Status == nil {
			return "-"
		}
		return *event.Status
	}

	// The user's message from their phone is theirs, though the source named them by a hidden id, and is not unread.
	mum := timeline("201000000004@lid")
	if newest := mum[0]; newest.Text != "Will do, see you Sunday" || !newest.FromMe || newest.SenderID != accountID || status(newest) != "sent" {
		t.Fatalf("the message from the user's phone = %+v", newest)
	}
	if unread := chats["201000000004@lid"].UnreadCount; unread != 2 {
		t.Fatalf("Mum's unread count = %d, want her two messages: the user's own message from their phone never counts (C150)", unread)
	}

	// Aisha has read the user's first message, and the second reached her.
	aisha := timeline("201000000001@lid")
	byText := map[string]timelineEvent{}
	for _, event := range aisha {
		byText[event.Text] = event
	}
	if got := status(byText["Got back last night, the durian was worth it"]); got != "read" {
		t.Fatalf("the user's first message to Aisha is %q, want read", got)
	}
	if got := status(byText["Thursday works, the usual place?"]); got != "delivered" {
		t.Fatalf("the user's second message to Aisha is %q, want delivered", got)
	}
	// An incoming reply quotes the message it answers.
	falcon := timeline("120363000000000101@g.us")
	var question, answer timelineEvent
	for _, event := range falcon {
		switch event.Text {
		case "Who can send the lychee deck to the client before 3pm?":
			question = event
		case "I can send the first half after lunch":
			answer = event
		}
	}
	if answer.ReplyTo == nil || answer.ReplyTo.MessageID != question.MessageID {
		t.Fatalf("Aisha's reply quotes %+v, want Ben's question %s", answer.ReplyTo, question.MessageID)
	}
	// In the group only two of the three have read the user's message: delivered, not read.
	if got := status(falcon[len(falcon)-3]); got != "delivered" {
		t.Fatalf("the user's message in Project Falcon is %q, want delivered until everyone has read", got)
	}

	// The late message came last but sits at its time, between the messages before and after it.
	var texts []string
	for index := len(aisha) - 1; index >= 0; index-- {
		texts = append(texts, aisha[index].Text)
	}
	late := slices.Index(texts, "Forgot to say, the table is under Rahman")
	if late != 2 || texts[1] != "Got back last night, the durian was worth it" || texts[3] != "Haha nice. Lunch on Thursday?" {
		t.Fatalf("the late message sits at %d in %q, want third, between 290 and 240 minutes before", late, texts)
	}
}
