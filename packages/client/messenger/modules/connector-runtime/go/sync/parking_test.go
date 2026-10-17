package sync

import (
	"context"
	"database/sql"
	"slices"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// otherChat is a second chat of testChat's account.
var otherChat = localmatrix.ChatScope{Network: "whatsapp", AccountID: "account-a", PortalID: "chat-b"}

func saveMessageIn(t *testing.T, store *localmatrix.Store, chat localmatrix.ChatScope, id string, sent time.Time, text string) {
	t.Helper()
	_, err := store.SaveInbound(context.Background(), localmatrix.InboundMessage{
		Network: chat.Network, AccountID: chat.AccountID, PortalID: chat.PortalID,
		ReceiverID: chat.AccountID, MessageID: id, RevisionID: "0", SenderID: "peer",
		SourceTime: sent, Text: text,
	})
	if err != nil {
		t.Fatal(err)
	}
}

func notEntitledOf(service *Service) int64 {
	status, _ := service.Status(context.Background())
	return status.NotEntitled
}

func quotaExhaustedOf(service *Service) int64 {
	status, _ := service.Status(context.Background())
	return status.QuotaExhausted
}

// streamedTexts lists the text of every message streamed, in job order.
func streamedTexts(api *fakeAPI) []string {
	texts := []string{}
	for _, window := range api.received() {
		for _, event := range window {
			if text, ok := event["text"].(string); ok {
				texts = append(texts, text)
			}
		}
	}
	return texts
}

// parkedItems counts queued items their chat's parking postponed: once it
// is the number of parked chats, the service has finished parking them.
func parkedItems(t *testing.T, db *sql.DB) int {
	t.Helper()
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM sync_queue JOIN sync_chat USING (chat_key)
		WHERE state = 'queued' AND eligible_after > 0 AND next_attempt_at = eligible_after`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func queuedFor(t *testing.T, service *Service, chat localmatrix.ChatScope) bool {
	t.Helper()
	pending, err := service.queue.pendingFor(context.Background(), chat.Key(), 0, service.clock.Now())
	if err != nil {
		t.Fatal(err)
	}
	return pending
}

func TestAParkedChatSyncsRightAfterTheHintAndAnUnfundedOneParksAgain(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour)
	saveMessage(t, store, "m0", sent, "hello")
	saveMessageIn(t, store, otherChat, "o0", sent, "other")
	clock := newFakeClock(time.Now().Add(time.Hour))
	start := clock.Now()
	api := newFakeAPI(t, clock)
	api.notEntitled[testChat.Key()] = true
	api.notEntitled[otherChat.Key()] = true
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return notEntitledOf(service) == 2 && parkedItems(t, db) == 2 })
	// A message that arrives while its chat is parked waits with it.
	saveMessage(t, store, "m1", sent.Add(time.Second), "more")
	otherLock := "POST " + chatPath(otherChat.Key(), "/upload-lock")
	asked := api.count(otherLock)

	// This phone assigns the chat to a paid group; the other stays unfunded.
	api.mu.Lock()
	api.notEntitled[testChat.Key()] = false
	api.mu.Unlock()
	if err := service.Resume(); err != nil {
		t.Fatal(err)
	}
	awaitStatus(t, hints, func() bool {
		return !queuedFor(t, service, testChat) && itemsIn(t, db, "done") == 2 && service.locks.count() == 0 &&
			api.count(otherLock) == asked+1 && notEntitledOf(service) == 1
	})
	// No time passed: the chat synced on the hint, not at its recheck.
	if !clock.Now().Equal(start) {
		t.Fatalf("the clock moved %v", clock.Now().Sub(start))
	}
	if texts := streamedTexts(api); !slices.Equal(texts, []string{"hello", "more"}) {
		t.Fatalf("streamed %v", texts)
	}
	// The unfunded chat is parked again, its window still queued.
	var eligibleAfter int64
	if err := db.QueryRow(`SELECT eligible_after FROM sync_chat WHERE chat_key = ?`, otherChat.Key()).
		Scan(&eligibleAfter); err != nil || eligibleAfter != millis(start.Add(notEntitledRecheck)) {
		t.Fatalf("other chat eligible after %d, %v", eligibleAfter, err)
	}
	if !queuedFor(t, service, otherChat) {
		t.Fatal("the unfunded chat's window left the queue")
	}
}

func TestANotEntitledAnswerThatCrossesAHintIsAskedAgainAtOnce(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	start := clock.Now()
	api := newFakeAPI(t, clock)
	stale := make(chan struct{})
	api.staleNotEntitled, api.lockStarted = stale, make(chan struct{}, 1)
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	select {
	case <-api.lockStarted:
	case <-time.After(15 * time.Second):
		t.Fatal("the service never asked for the lock")
	}
	// The assignment settles while the API answers from before it.
	if err := service.Resume(); err != nil {
		t.Fatal(err)
	}
	close(stale)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && service.locks.count() == 0 })
	if !clock.Now().Equal(start) || api.count("POST "+chatPath(testChat.Key(), "/upload-lock")) != 2 {
		t.Fatalf("clock moved %v; lock requests %v", clock.Now().Sub(start), api.requests)
	}
	var eligibleAfter int64
	if err := db.QueryRow(`SELECT eligible_after FROM sync_chat`).Scan(&eligibleAfter); err != nil || eligibleAfter != 0 {
		t.Fatalf("eligible after %d, %v", eligibleAfter, err)
	}
}

func TestAChatFundedElsewhereSyncsWhatArrivedWhileParkedAtItsRecheck(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour)
	saveMessage(t, store, "m0", sent, "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	start := clock.Now()
	api := newFakeAPI(t, clock)
	api.notEntitled[testChat.Key()] = true
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return notEntitledOf(service) == 1 && parkedItems(t, db) == 1 })
	saveMessage(t, store, "m1", sent.Add(time.Second), "more")
	// Another member assigns the chat: no hint reaches this phone.
	api.mu.Lock()
	api.notEntitled[testChat.Key()] = false
	api.mu.Unlock()
	// A step of a 180th of the recheck reaches it in as many steps whatever its length.
	advanceUntil(t, clock, notEntitledRecheck/180, func() bool { return itemsIn(t, db, "done") == 2 && service.locks.count() == 0 })
	if waited := clock.Now().Sub(start); waited < notEntitledRecheck {
		t.Fatalf("synced after %v, before the recheck", waited)
	}
	// Time moves while the lane works, so a window may be retried after the other.
	texts := streamedTexts(api)
	slices.Sort(texts)
	if !slices.Equal(texts, []string{"hello", "more"}) {
		t.Fatalf("streamed %v", texts)
	}
}

func TestAQuotaExhaustedChatWaitsForTheFeedHintAndKeepsItsWindow(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	start := clock.Now()
	api := newFakeAPI(t, clock)
	// The Space's period ends in six hours (C134).
	wait := 6 * time.Hour
	api.quotaExhausted[testChat.Key()] = wait
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return quotaExhaustedOf(service) == 1 && parkedItems(t, db) == 1 })
	// A chat parked for want of messages is not one that no paid group funds.
	if notEntitledOf(service) != 0 {
		t.Fatalf("a quota-parked chat counted as not entitled")
	}
	// Nothing was enqueued, and the window waits in the queue, parked until the period's end.
	if len(api.jobs) != 0 || !queuedFor(t, service, testChat) {
		t.Fatalf("jobs %d, queued %v", len(api.jobs), queuedFor(t, service, testChat))
	}
	var eligibleAfter int64
	if err := db.QueryRow(`SELECT eligible_after FROM sync_chat`).Scan(&eligibleAfter); err != nil || eligibleAfter != millis(start.Add(wait)) {
		t.Fatalf("parked until %d, want %d: %v", eligibleAfter, millis(start.Add(wait)), err)
	}
	// A message that arrives while the chat is parked waits with it, and no request is made.
	saveMessage(t, store, "m1", time.Now().Add(-time.Minute), "more")
	asked := api.count("POST " + chatPath(testChat.Key(), "/windows"))

	// The change feed reports the Space's usage changed (a renewal or an upgrade): the hint ends the parking.
	api.mu.Lock()
	delete(api.quotaExhausted, testChat.Key())
	api.mu.Unlock()
	if err := service.Resume(); err != nil {
		t.Fatal(err)
	}
	awaitStatus(t, hints, func() bool {
		return !queuedFor(t, service, testChat) && itemsIn(t, db, "done") == 2 && service.locks.count() == 0
	})
	// No time passed: the chat synced on the hint, not at the period's end.
	if !clock.Now().Equal(start) {
		t.Fatalf("the clock moved %v", clock.Now().Sub(start))
	}
	if now := api.count("POST " + chatPath(testChat.Key(), "/windows")); now <= asked {
		t.Fatalf("the window was not enqueued after the hint: %d requests", now)
	}
	if texts := streamedTexts(api); !slices.Equal(texts, []string{"hello", "more"}) {
		t.Fatalf("streamed %v", texts)
	}
}

func TestAQuotaExhaustedChatSyncsAtThePeriodEndWithoutAHint(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	start := clock.Now()
	api := newFakeAPI(t, clock)
	wait := 90 * time.Minute
	api.quotaExhausted[testChat.Key()] = wait
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return quotaExhaustedOf(service) == 1 && parkedItems(t, db) == 1 })
	// The period renews: nothing reaches the phone, and its time comes.
	api.mu.Lock()
	delete(api.quotaExhausted, testChat.Key())
	api.mu.Unlock()
	advanceUntil(t, clock, wait/90, func() bool { return itemsIn(t, db, "done") == 1 && service.locks.count() == 0 })
	if waited := clock.Now().Sub(start); waited < wait {
		t.Fatalf("synced after %v, before the period ended", waited)
	}
}

func TestAQuotaRefusalWaitsForTheAPIsTimeWithinTheBounds(t *testing.T) {
	for _, test := range []struct{ after, want time.Duration }{
		{0, quotaRecheckMin},
		{time.Second, quotaRecheckMin},
		{6 * time.Hour, 6 * time.Hour},
		{30 * 24 * time.Hour, quotaRecheckMax},
	} {
		if got := quotaRecheck(test.after); got != test.want {
			t.Errorf("quotaRecheck(%v) = %v, want %v", test.after, got, test.want)
		}
	}
}
