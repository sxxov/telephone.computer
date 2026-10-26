package sync

import (
	"context"
	"testing"
	"time"
)

// OpenAI's spend limit (C141) holds new paid work: the API answers a window, a history run or an edit
// llm_budget_reached with the end of its hold as Retry-After. That is the API's refusal, not the item's: the chat's
// items wait the hold out without spending an attempt, and ask again when it ends.

func TestAnEnqueueRefusedForTheSpendLimitIsAHoldThatWaitsTheServersRetryAfter(t *testing.T) {
	service := &Service{}
	cases := []struct {
		name  string
		after time.Duration
		want  time.Duration
	}{
		{"the server's wait", 8 * time.Minute, 8 * time.Minute},
		{"a hold about to end", time.Second, spendHoldMin},
		{"no wait named", 0, spendHoldMax},
		{"longer than the API's hold can be", 3 * time.Hour, spendHoldMax},
	}
	for _, c := range cases {
		got := service.enqueueAnswer(answer{Kind: "llm_budget_reached", RetryAfter: c.after})
		if got.kind != outcomeSpendHeld || got.code != "llm_budget_reached" || spendHold(got.after) != c.want {
			t.Errorf("%s: outcome %+v waits %v, want a spend hold of %v", c.name, got, spendHold(got.after), c.want)
		}
	}
	// The other 503 answers a retry names are still counted attempts.
	if got := service.enqueueAnswer(answer{Kind: "capacity_exhausted", RetryAfter: time.Minute}); got.kind != outcomeRetry {
		t.Errorf("capacity_exhausted = %+v, want a counted retry", got)
	}
}

// heldItem reads the chat's one queued item: its attempts and when it is next due.
func heldItem(t *testing.T, service *Service) (attempts int, due int64) {
	t.Helper()
	if err := service.queue.db.QueryRow(`SELECT attempts, next_attempt_at FROM sync_queue WHERE state = 'queued'`).
		Scan(&attempts, &due); err != nil {
		t.Fatal(err)
	}
	return attempts, due
}

func TestALiveWindowRefusedForTheSpendLimitWaitsTheHoldWithoutSpendingAnAttemptThenSyncs(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	wait := 8 * time.Minute
	api.llmHeld[testChat.Key()] = wait
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	windows := "POST " + chatPath(testChat.Key(), "/windows")
	awaitStatus(t, hints, func() bool { return api.count(windows) == 1 && service.locks.count() == 0 })
	status, _ := service.Status(context.Background())
	if status.Failed != 0 {
		t.Fatalf("a refusal for the spend limit counted as a failure: %+v", status)
	}
	attempts, due := heldItem(t, service)
	if want := millis(clock.Now().Add(wait)); attempts != 0 || due != want {
		t.Fatalf("held item has %d attempts and is due at %d, want none and %d", attempts, due, want)
	}

	// The limit is raised; the item asks again when the hold ends, and not before.
	api.mu.Lock()
	delete(api.llmHeld, testChat.Key())
	api.mu.Unlock()
	waitUntil(t, func() bool { return clock.hasWaiter(time.UnixMilli(due)) })
	if api.count(windows) != 1 {
		t.Fatal("the window was sent again before the hold ended")
	}
	clock.Advance(wait)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
	if texts := streamedTexts(api); len(texts) != 1 || texts[0] != "hello" {
		t.Fatalf("streamed %v", texts)
	}
}

func TestAHoldThatStandsForDaysNeverGivesUpTheItem(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	wait := 10 * time.Minute
	api.llmHeld[testChat.Key()] = wait
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	windows := "POST " + chatPath(testChat.Key(), "/windows")
	// More refusals than an item has attempts: a day and a half of holds.
	for round := 1; round <= maxAttempts+6; round++ {
		awaitStatus(t, hints, func() bool { return api.count(windows) == round && service.locks.count() == 0 })
		attempts, due := heldItem(t, service)
		if attempts != 0 {
			t.Fatalf("after %d refusals the item has spent %d attempts", round, attempts)
		}
		waitUntil(t, func() bool { return clock.hasWaiter(time.UnixMilli(due)) })
		clock.Advance(wait)
	}
	api.mu.Lock()
	delete(api.llmHeld, testChat.Key())
	api.mu.Unlock()
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
	if status, _ := service.Status(context.Background()); status.Failed != 0 {
		t.Fatalf("an item failed while the limit held: %+v", status)
	}
}

func TestAHistoryRunRefusedForTheSpendLimitWaitsTheHoldAndThenStarts(t *testing.T) {
	db, store := openTestStore(t)
	saveBacklog(t, store, testChat, backlogSize, time.Now().Add(-time.Hour).UTC())
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	wait := 5 * time.Minute
	api.llmHeld[testChat.Key()] = wait
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	runs := "POST " + chatPath(testChat.Key(), "/history-runs")
	awaitStatus(t, hints, func() bool { return api.count(runs) == 1 && service.locks.count() == 0 })
	attempts, due := heldItem(t, service)
	if want := millis(clock.Now().Add(wait)); attempts != 0 || due != want {
		t.Fatalf("held history run has %d attempts and is due at %d, want none and %d", attempts, due, want)
	}
	api.mu.Lock()
	delete(api.llmHeld, testChat.Key())
	api.mu.Unlock()
	waitUntil(t, func() bool { return clock.hasWaiter(time.UnixMilli(due)) })
	clock.Advance(wait)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
	if api.count(runs) != 2 {
		t.Fatalf("%d run requests, want the refused one and the one after the hold", api.count(runs))
	}
}

// A job the API accepted and put back to wait for OpenAI's limit (C141) is accepted work: its stream ticket is
// refused llm_budget_reached while the hold lasts, and the device must not give the item up however long that is. The
// ticket loop gives up after streamAttempts tries and an item after maxAttempts; a hold costs neither.
func TestADeferredJobHeldFarLongerThanTheTicketTriesIsNeverGivenUpAndThenStreams(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	wait := 10 * time.Minute
	api.llmHeldTickets[testChat.Key()] = wait
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	tickets := "POST /v2/jobs/job-1/stream-ticket"
	// More refused tickets than the loop's tries, over more time than its two hours.
	rounds := streamAttempts + 10
	for round := 1; round <= rounds; round++ {
		awaitStatus(t, hints, func() bool { return api.count(tickets) == round && service.locks.count() == 0 })
		attempts, due := heldItem(t, service)
		if attempts != 0 {
			t.Fatalf("after %d refused tickets the item has spent %d attempts", round, attempts)
		}
		waitUntil(t, func() bool { return clock.hasWaiter(time.UnixMilli(due)) })
		clock.Advance(wait)
	}
	if status, _ := service.Status(context.Background()); status.Failed != 0 {
		t.Fatalf("an item failed while the limit held: %+v", status)
	}
	// The limit is raised: the same job is streamed, and was never enqueued twice.
	api.mu.Lock()
	delete(api.llmHeldTickets, testChat.Key())
	api.mu.Unlock()
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
	if texts := streamedTexts(api); len(texts) != 1 || texts[0] != "hello" {
		t.Fatalf("streamed %v", texts)
	}
	if len(api.jobs) != 1 {
		t.Fatalf("%d jobs on the server, want the one the window made", len(api.jobs))
	}
}
