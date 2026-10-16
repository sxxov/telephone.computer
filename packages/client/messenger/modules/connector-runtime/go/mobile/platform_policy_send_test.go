package mobile

import (
	"context"
	"encoding/json"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// Sends under the platform policy (C130, M12), through mautrix-whatsapp's
// and whatsmeow's own code against fakeWhatsApp (whatsapp_server_test.go),
// with the gate and the policy on a test clock.

type pacedFixture struct {
	*sendFixture
	clock  *testClock
	second chatRef
	hints  *atomic.Int64
}

func newPacedFixture(t *testing.T, accountID string) *pacedFixture {
	t.Helper()
	fixture := newSendFixture(t, accountID)
	clock := newTestClock()
	hints := &atomic.Int64{}
	runtime := fixture.runtime
	runtime.policy.clock, runtime.gate.clock = clock, clock
	runtime.policy.changed = func() { hints.Add(1) }
	other := types.NewJID("2088888"+accountID[len(accountID)-4:], types.HiddenUserServer)
	createPortalRoom(t, runtime, accountID, other.String())
	return &pacedFixture{sendFixture: fixture, clock: clock, hints: hints,
		second: chatRef{Network: "whatsapp", AccountID: accountID, ConversationID: other.String()}}
}

func (fixture *pacedFixture) request(chat chatRef, commandID string) string {
	return sendRequest(fixture.runtime, chat, map[string]any{"commandId": commandID, "text": "hello " + commandID})
}

func (fixture *pacedFixture) sendText(t *testing.T, chat chatRef, commandID string) sendMessageResponse {
	t.Helper()
	return callSend[sendMessageResponse](t, fixture.runtime, "sendMessage", fixture.request(chat, commandID))
}

// sendAsync is a tap that has not returned yet.
func (fixture *pacedFixture) sendAsync(chat chatRef, commandID string) <-chan sendMessageResponse {
	done := make(chan sendMessageResponse, 1)
	go func() {
		var response sendMessageResponse
		encoded, err := fixture.runtime.Call("sendMessage", fixture.request(chat, commandID))
		if err == nil {
			err = json.Unmarshal([]byte(encoded), &response)
		}
		if err != nil {
			response = sendMessageResponse{Outcome: "error: " + err.Error()}
		}
		done <- response
	}()
	return done
}

// spacingWaits is how many sends wait out the spacing now.
func (fixture *pacedFixture) spacingWaits() int {
	return fixture.clock.waitingUnder(sendQueueWait)
}

func (fixture *pacedFixture) queued() int {
	fixture.runtime.gate.mu.Lock()
	defer fixture.runtime.gate.mu.Unlock()
	return len(fixture.runtime.gate.queue)
}

func (fixture *pacedFixture) claimed(t *testing.T) []string {
	t.Helper()
	rows, err := fixture.runtime.db.Query(`SELECT command_id FROM local_send_outbox ORDER BY rowid`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var commands []string
	for rows.Next() {
		var commandID string
		if err := rows.Scan(&commandID); err != nil {
			t.Fatal(err)
		}
		commands = append(commands, commandID)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return commands
}

func (fixture *pacedFixture) accountStatus(t *testing.T) accountStatus {
	t.Helper()
	return callNative[accountStatus](t, fixture.runtime, "readAccountStatus",
		nativeRequest(t, fixture.runtime, map[string]any{"accountId": fixture.chat.AccountID}))
}

func expectPending(t *testing.T, what string, done <-chan sendMessageResponse) {
	t.Helper()
	select {
	case response := <-done:
		t.Fatalf("%s returned early: %+v", what, response)
	case <-time.After(150 * time.Millisecond):
	}
}

func expectSaved(t *testing.T, what string, done <-chan sendMessageResponse) {
	t.Helper()
	select {
	case response := <-done:
		if response.Outcome != "saved" || response.Record == nil || response.Record.Status != "source_confirmed" {
			t.Fatalf("%s = %+v", what, response)
		}
	case <-time.After(10 * time.Second):
		t.Fatalf("%s never returned", what)
	}
}

func TestSendsLeaveOneAtATimeInOrderAndSpacedAcrossChats(t *testing.T) {
	fixture := newPacedFixture(t, "60123456880")

	// Within one chat sends are only ordered: no spacing.
	for _, commandID := range []string{"a1", "a2"} {
		if sent := fixture.sendText(t, fixture.chat, commandID); sent.Outcome != "saved" || sent.Record.Status != "source_confirmed" {
			t.Fatalf("send %s = %+v", commandID, sent)
		}
	}
	if fixture.server.sends() != 2 || fixture.spacingWaits() != 0 {
		t.Fatalf("two sends in one chat: %d reached the source, %d waits", fixture.server.sends(), fixture.spacingWaits())
	}

	// A send to another chat right after waits out the spacing, and the tap
	// behind it queues: neither is dropped, neither jumps ahead.
	b1 := fixture.sendAsync(fixture.second, "b1")
	eventually(t, "b1 to wait for its spacing", func() (int, bool) { return fixture.spacingWaits(), fixture.spacingWaits() == 1 })
	a3 := fixture.sendAsync(fixture.chat, "a3")
	eventually(t, "a3 to queue behind b1", func() (int, bool) { return fixture.queued(), fixture.queued() == 1 })
	expectPending(t, "b1", b1)
	expectPending(t, "a3", a3)
	if fixture.server.sends() != 2 {
		t.Fatalf("a send reached the source before its turn: %d", fixture.server.sends())
	}

	fixture.clock.advance(sendSpacing - time.Millisecond)
	expectPending(t, "b1 just short of the spacing", b1)
	fixture.clock.advance(time.Millisecond)
	expectSaved(t, "b1", b1)
	if fixture.server.sends() != 3 {
		t.Fatalf("b1 did not reach the source: %d", fixture.server.sends())
	}

	// a3 is another chat than the last send, so it waits its own spacing.
	eventually(t, "a3 to wait for its spacing", func() (int, bool) { return fixture.spacingWaits(), fixture.spacingWaits() == 1 })
	expectPending(t, "a3", a3)
	fixture.clock.advance(sendSpacing)
	expectSaved(t, "a3", a3)

	if got := fixture.claimed(t); !slices.Equal(got, []string{"a1", "a2", "b1", "a3"}) {
		t.Fatalf("sends were claimed in the order %v, want the order of the taps", got)
	}
	if fixture.server.sends() != 4 {
		t.Fatalf("the source took %d messages, want 4", fixture.server.sends())
	}
}

func TestATapThatCannotGetItsTurnInTimeIsAnsweredUnavailableAndSendsLater(t *testing.T) {
	fixture := newPacedFixture(t, "60123456881")
	// Something else holds the gate: a long send.
	leave, err := fixture.runtime.gate.enter(context.Background(), fixture.second)
	if err != nil {
		t.Fatal(err)
	}
	tap := fixture.sendAsync(fixture.chat, "late-1")
	eventually(t, "the tap to queue", func() (int, bool) { return fixture.queued(), fixture.queued() == 1 })
	fixture.clock.advance(sendQueueWait)
	select {
	case response := <-tap:
		if response.Outcome != "unavailable" || response.Record != nil {
			t.Fatalf("a tap past its wait = %+v", response)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("a tap past its wait never returned")
	}
	if rows := fixture.claimed(t); len(rows) != 0 || fixture.server.sends() != 0 || fixture.queued() != 0 {
		t.Fatalf("the unavailable tap saved %v, sent %d, left %d queued", rows, fixture.server.sends(), fixture.queued())
	}
	// The app still holds the draft: the same command sends once the gate is free.
	leave(false)
	if sent := fixture.sendText(t, fixture.chat, "late-1"); sent.Outcome != "saved" || sent.Record.Status != "source_confirmed" {
		t.Fatalf("the tap sent later = %+v", sent)
	}
}

func TestRateLimitedSendBacksOffAndTheNextSendWaitsWithoutRetrying(t *testing.T) {
	fixture := newPacedFixture(t, "60123456882")
	fixture.server.rateLimitNext(1)
	first := fixture.sendText(t, fixture.chat, "limited-1")
	// WhatsApp refused the message; the saved command stays unknown, as
	// before, because the source answered after the dispatch marker.
	if first.Outcome != "saved" || first.Record == nil || first.Record.Status != "outcome_unknown" {
		t.Fatalf("the rate-limited send = %+v", first)
	}
	waiting := fixture.accountStatus(t)
	if waiting.State != accountWaiting || waiting.Reason == nil || *waiting.Reason != reasonRateLimited || waiting.RetryAt == nil {
		t.Fatalf("after a 429 the account is %+v", waiting)
	}
	retryAt, err := time.Parse(time.RFC3339Nano, *waiting.RetryAt)
	if err != nil {
		t.Fatal(err)
	}
	if wait := retryAt.Sub(fixture.clock.Now()); wait < rateLimitBackoffBase/2 || wait >= rateLimitBackoffBase {
		t.Fatalf("first backoff = %v, want [%v, %v)", wait, rateLimitBackoffBase/2, rateLimitBackoffBase)
	}

	// While it waits, a tap saves nothing and reaches nobody: no retry loop.
	held := fixture.sendText(t, fixture.chat, "limited-2")
	if held.Outcome != "unavailable" || fixture.server.sends() != 1 || len(fixture.claimed(t)) != 1 {
		t.Fatalf("a send during the wait = %+v, %d at the source, %d claimed", held, fixture.server.sends(), len(fixture.claimed(t)))
	}

	// The wait ends on its own clock, the app is told, and the same command sends.
	hints := fixture.hints.Load()
	fixture.clock.advance(retryAt.Sub(fixture.clock.Now()))
	eventually(t, "the end of the wait to be announced", func() (int64, bool) { return fixture.hints.Load(), fixture.hints.Load() > hints })
	if state := fixture.accountStatus(t); state.State != accountOK {
		t.Fatalf("after the wait the account is %+v", state)
	}
	if sent := fixture.sendText(t, fixture.chat, "limited-2"); sent.Outcome != "saved" || sent.Record.Status != "source_confirmed" {
		t.Fatalf("the send after the wait = %+v", sent)
	}
	// The send that succeeded ended the run of limits.
	fixture.server.rateLimitNext(1)
	fixture.sendText(t, fixture.chat, "limited-3")
	again := fixture.accountStatus(t)
	retryAt, _ = time.Parse(time.RFC3339Nano, *again.RetryAt)
	if wait := retryAt.Sub(fixture.clock.Now()); again.State != accountWaiting || wait >= rateLimitBackoffBase {
		t.Fatalf("a limit after a success waited %v in state %s, want the base again", wait, again.State)
	}
}

func TestTemporaryBanStopsSendsAndTheSourceAndNeverPairsAgain(t *testing.T) {
	fixture := newPacedFixture(t, "60123456883")
	if sent := fixture.sendText(t, fixture.chat, "before-ban"); sent.Outcome != "saved" {
		t.Fatalf("send before the ban = %+v", sent)
	}
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.TemporaryBan{Code: events.TempBanSentTooManySameMessage, Expire: 6 * time.Hour})

	banned := fixture.accountStatus(t)
	if banned.State != accountRestricted || banned.Reason == nil || *banned.Reason != "temporary_ban_104" || banned.RetryAt == nil {
		t.Fatalf("after a temporary ban the account is %+v", banned)
	}
	eventually(t, "the source connection to stop", func() (bool, bool) { return true, !fixture.client.Client.IsConnected() })

	// Sends stop: nothing is saved and nothing reaches the source, whatever the tap.
	sends := fixture.server.sends()
	for _, commandID := range []string{"after-ban-1", "after-ban-2"} {
		if held := fixture.sendText(t, fixture.chat, commandID); held.Outcome != "unavailable" {
			t.Fatalf("a send during the ban = %+v", held)
		}
	}
	if fixture.server.sends() != sends || len(fixture.claimed(t)) != 1 {
		t.Fatalf("a send got through the ban: %d at the source, %v claimed", fixture.server.sends(), fixture.claimed(t))
	}

	// Never paired again by the runtime: the account stays linked, and a new
	// pairing is refused while it does.
	if _, err := fixture.runtime.StartWhatsAppPhoneLogin(fixture.runtime.connectionID, fixture.runtime.generation); err == nil || err.Error() != "WhatsApp account relinking requires review" {
		t.Fatalf("a pairing started during the ban: %v", err)
	}
	if logins := len(fixture.runtime.bridge.GetAllCachedUserLogins()); logins != 1 {
		t.Fatalf("the ban left %d linked accounts, want the same one", logins)
	}
	if state := fixture.accountStatus(t); state.State != accountRestricted {
		t.Fatalf("the restriction lifted by itself: %+v", state)
	}

	// Only the source accepting the account again lifts it.
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Connected{})
	if state := fixture.accountStatus(t); state.State != accountOK {
		t.Fatalf("after the source connected again the account is %+v", state)
	}
}

func TestQuietAccountAsksForThePrimaryPhoneUntilTheSourceSpeaks(t *testing.T) {
	fixture := newPacedFixture(t, "60123456884")
	policy, account := fixture.runtime.policy, fixture.chat.AccountID
	policy.mu.Lock()
	policy.accounts[account].lastData = fixture.clock.Now().Add(-accountQuietAfter)
	policy.mu.Unlock()

	quiet := fixture.accountStatus(t)
	if quiet.State != accountNeedsPrimaryPhone || quiet.Reason == nil || *quiet.Reason != reasonQuietSource || quiet.RetryAt != nil {
		t.Fatalf("an account quiet for 12 days is %+v", quiet)
	}
	// It is a warning: sends still go.
	if sent := fixture.sendText(t, fixture.chat, "quiet-1"); sent.Outcome != "saved" || sent.Record.Status != "source_confirmed" {
		t.Fatalf("a send while the account is quiet = %+v", sent)
	}
	hints := fixture.hints.Load()
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Presence{})
	if state := fixture.accountStatus(t); state.State != accountOK {
		t.Fatalf("after the source sent something the account is %+v", state)
	}
	if fixture.hints.Load() != hints+1 {
		t.Fatalf("the return of data sent %d hints, want 1", fixture.hints.Load()-hints)
	}
}

// Connecting and sending put no presence and no typing node on the wire:
// the account never shows as online, and no chat sees it typing (R5). The
// presence whatsmeow sends to set a push name is "unavailable", never "available".
func TestConnectingAndSendingPutNoPresenceOrTypingOnTheWire(t *testing.T) {
	fixture := newPacedFixture(t, "60123456885")
	fixture.sendText(t, fixture.chat, "quiet-wire-1")
	next := fixture.sendAsync(fixture.second, "quiet-wire-2")
	eventually(t, "the second send to wait for its spacing", func() (int, bool) { return fixture.spacingWaits(), fixture.spacingWaits() == 1 })
	fixture.clock.advance(sendSpacing)
	expectSaved(t, "the second send", next)
	_, presences, typing := fixture.server.quiet()
	for _, presence := range presences {
		if presence == "available" {
			t.Fatalf("the account was shown online: presences %v", presences)
		}
	}
	if typing != 0 {
		t.Fatalf("%d typing indicators went out", typing)
	}
}

// An account's quiet count starts from what the store knows, so a phone that
// was off for a fortnight asks for the primary phone as soon as the account
// loads, without waiting twelve more days.
func TestQuietCountStartsFromTheNewestEventTheStoreKnows(t *testing.T) {
	fixture := newPacedFixture(t, "60123456886")
	const account = "60123456887"
	observed := fixture.clock.Now().Add(-13 * 24 * time.Hour)
	if _, err := fixture.runtime.db.Exec(`INSERT INTO local_event (event_id, network, account_id, portal_id, receiver_id, message_id, part_id, revision_id,
		sender_id, source_time, text, reply_to_id, media_handle, observed_at) VALUES ('$old', 'whatsapp', ?, 'portal', ?, 'message', '', '0', 'sender', ?, '', '', '', ?)`,
		account, account, observed.Format(time.RFC3339Nano), observed.Format(time.RFC3339Nano)); err != nil {
		t.Fatal(err)
	}
	seen := fixture.runtime.lastDataAt(account)
	if !seen.Equal(observed) {
		t.Fatalf("the store's newest data time = %v, want %v", seen, observed)
	}
	fixture.runtime.policy.linked(account, seen)
	if state := fixture.runtime.policy.status(account); state.State != accountNeedsPrimaryPhone {
		t.Fatalf("an account whose newest event is 13 days old is %+v", state)
	}
}
