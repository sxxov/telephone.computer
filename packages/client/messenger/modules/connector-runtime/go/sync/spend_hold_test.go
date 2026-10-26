package sync

import (
	"context"
	"testing"
	"time"
)

// OpenAI's spend limit (C141, C143). A job OpenAI refuses is accepted work: the API puts it back to run again after
// a short delay, and answers its stream ticket llm_budget_reached with the time until then. That is the API's
// answer, not the item's: the item waits without spending a try or an attempt, and asks again, however many times
// the limit refuses the job. A worker refused by the limit closes the job socket 1013 and the device asks for a new
// ticket, which that answer ends; the reconnect loop's tries are not spent by these cycles.

func TestATicketRefusedForTheSpendLimitIsAHoldThatWaitsTheServersRetryAfter(t *testing.T) {
	service := &Service{}
	cases := []struct {
		name  string
		after time.Duration
		want  time.Duration
	}{
		{"the server's wait", 30 * time.Second, 30 * time.Second},
		{"a job about to run", time.Second, spendHoldMin},
		{"no wait named", 0, spendHoldMax},
		{"longer than the API's delay can be", 3 * time.Hour, spendHoldMax},
	}
	for _, c := range cases {
		got := service.streamOutcome(streamResult{End: streamSpendHeld, After: c.after}, nil)
		if got.kind != outcomeSpendHeld || got.code != "llm_budget_reached" || spendHold(got.after) != c.want {
			t.Errorf("%s: outcome %+v waits %v, want a spend hold of %v", c.name, got, spendHold(got.after), c.want)
		}
	}
	// The other 503 answers a retry names are still counted attempts.
	if got := service.enqueueAnswer(answer{Kind: "capacity_exhausted", RetryAfter: time.Minute}); got.kind != outcomeRetry {
		t.Errorf("capacity_exhausted = %+v, want a counted retry", got)
	}
}

// itemAttempts reads the attempts the chat's one item has spent.
func itemAttempts(t *testing.T, service *Service) int {
	t.Helper()
	var attempts int
	if err := service.queue.db.QueryRow(`SELECT attempts FROM sync_queue`).Scan(&attempts); err != nil {
		t.Fatal(err)
	}
	return attempts
}

// refusedRuns is how many runs OpenAI has refused so far.
func (f *fakeAPI) refusedRuns() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.spendRuns
}

// advanceToNext moves time on to the earliest waiter and fires it: time passes as it would, never past a wait that a
// real clock would have fired first. It says whether anything waited.
func (c *fakeClock) advanceToNext() bool {
	c.mu.Lock()
	if len(c.waiters) == 0 {
		c.mu.Unlock()
		return false
	}
	earliest := c.waiters[0].at
	for _, waiter := range c.waiters {
		if waiter.at.Before(earliest) {
			earliest = waiter.at
		}
	}
	step := max(earliest.Sub(c.now), 0)
	c.mu.Unlock()
	c.Advance(step)
	return true
}

// advanceToNextUntil lets time pass wait by wait, only while the service is idle, until condition holds.
func advanceToNextUntil(t *testing.T, clock *fakeClock, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met in time")
		}
		time.Sleep(2 * time.Millisecond)
		clock.advanceToNext()
	}
}

// A window whose job OpenAI refuses more times than the reconnect loop has tries (streamAttempts) and an item has
// attempts (maxAttempts), over far more time than the loop's two hours, is never given up, and streams the moment
// OpenAI accepts it. Each cycle is a run that is refused (the worker closes 1013), the new ticket answered
// llm_budget_reached, the wait, and a ticket again.
func TestAJobOpenAIRefusesFarMoreOftenThanTheTicketTriesIsNeverGivenUpAndThenStreams(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	rounds := streamAttempts + 20
	api.spendRefusals = rounds
	start := clock.Now()
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	// Time passes wait by wait, only while the service is idle: the reconnect's second, then the job's own delay.
	advanceToNextUntil(t, clock, func() bool { return api.refusedRuns() == rounds })
	// The refusals end; the next run streams.
	advanceToNextUntil(t, clock, func() bool { return itemsIn(t, db, "done") == 1 })
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
	if status, _ := service.Status(context.Background()); status.Failed != 0 {
		t.Fatalf("an item failed while the limit held: %+v", status)
	}
	if attempts := itemAttempts(t, service); attempts != 0 {
		t.Fatalf("the item spent %d attempts on %d refusals", attempts, rounds)
	}
	if elapsed := clock.Now().Sub(start); elapsed < time.Duration(rounds)*spendRetry {
		t.Fatalf("only %v passed over %d refusals of %v each", elapsed, rounds, spendRetry)
	}
	if texts := streamedTexts(api); len(texts) != 1 || texts[0] != "hello" {
		t.Fatalf("streamed %v", texts)
	}
	// The same job throughout: the enqueue is idempotent, so no refusal made another job.
	api.mu.Lock()
	defer api.mu.Unlock()
	if len(api.jobs) != 1 {
		t.Fatalf("%d jobs on the server, want the one the window made", len(api.jobs))
	}
}

// A refused run holds the item for the job's own delay: the item spends no attempt, is not failed, and asks for the
// job's ticket again only when the job runs again.
func TestARefusedRunHoldsTheItemUntilTheJobRunsAgain(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.spendRefusals = 1
	service, _ := startTestService(t, testConfig(db, api, clock), store)
	tickets := "POST /v2/jobs/job-1/stream-ticket"
	// The worker closes the socket 1013; the reconnect asks again after a second and is told to wait.
	waitUntil(t, func() bool { return clock.hasWaiter(clock.Now().Add(retryBase)) })
	if api.refusedRuns() != 1 {
		t.Fatalf("%d runs refused, want 1", api.refusedRuns())
	}
	clock.Advance(retryBase)
	waitUntil(t, func() bool { return api.count(tickets) == 2 && service.locks.count() == 0 })
	if status, _ := service.Status(context.Background()); status.Failed != 0 {
		t.Fatalf("a refusal for the spend limit counted as a failure: %+v", status)
	}
	if attempts := itemAttempts(t, service); attempts != 0 {
		t.Fatalf("held item has spent %d attempts", attempts)
	}
	var due int64
	if err := service.queue.db.QueryRow(`SELECT next_attempt_at FROM sync_queue WHERE state = 'queued'`).Scan(&due); err != nil {
		t.Fatal(err)
	}
	// Due when the job runs again: the delay, less the second the reconnect waited.
	if want := millis(clock.Now().Add(spendRetry - retryBase)); due != want {
		t.Fatalf("the item is due at %d, want %d", due, want)
	}
	waitUntil(t, func() bool { return clock.hasWaiter(time.UnixMilli(due)) })
	if api.count(tickets) != 2 {
		t.Fatal("a ticket was asked for before the job runs again")
	}
	clock.Advance(spendRetry)
	waitUntil(t, func() bool { return itemsIn(t, db, "done") == 1 })
}
