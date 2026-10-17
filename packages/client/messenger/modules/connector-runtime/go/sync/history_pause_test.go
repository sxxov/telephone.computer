package sync

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// A Space's history pauses itself at the gift plus its share of the period's messages, or the member pauses their own
// (BP-04): the API answers a history run start or a history job's stream ticket history_paused, and the service parks
// that chat's history alone until the change feed, a continue or a resume, or the period's end. Live windows go on. The
// history lane takes the newest chats first, and a chat's runs in plan order.

var (
	thirdChat = localmatrix.ChatScope{Network: "whatsapp", AccountID: "account-a", PortalID: "chat-c"}
	// backlogSize is more than one live window takes, so the planner makes a history run of it.
	backlogSize = LiveWindowMaxMessages + 20
)

// saveBacklog saves count messages of a chat, an hour apart-by-second from start, so the chat's newest is start+count seconds.
func saveBacklog(t *testing.T, store *localmatrix.Store, chat localmatrix.ChatScope, count int, start time.Time) {
	t.Helper()
	for index := range count {
		saveMessageIn(t, store, chat, fmt.Sprintf("%s-%d", chat.PortalID, index), start.Add(time.Duration(index)*time.Second),
			fmt.Sprintf("%s message %d", chat.PortalID, index))
	}
}

func historyPausedOf(service *Service) int64 {
	status, _ := service.Status(context.Background())
	return status.HistoryPaused
}

func historyKeys(t *testing.T, db *sql.DB, state string) []string {
	t.Helper()
	rows, err := db.Query(`SELECT chat_key FROM sync_queue WHERE kind = 'history_run' AND state = ? ORDER BY id`, state)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	keys := []string{}
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			t.Fatal(err)
		}
		keys = append(keys, key)
	}
	return keys
}

func TestChatsArePlannedNewestFirstWhateverTheirKeys(t *testing.T) {
	db, store := openTestStore(t)
	day := 24 * time.Hour
	base := time.Now().Add(-30 * day).UTC()
	// Activity: the third chat's newest message is the latest, then the first's, then the second's.
	saveBacklog(t, store, testChat, backlogSize, base.Add(5*day))
	saveBacklog(t, store, otherChat, backlogSize, base.Add(1*day))
	saveBacklog(t, store, thirdChat, backlogSize, base.Add(9*day))
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 3 })
	want := []string{thirdChat.Key(), testChat.Key(), otherChat.Key()}
	if got := historyKeys(t, db, "done"); !slices.Equal(got, want) {
		t.Fatalf("planned in the order %v, want newest first %v", got, want)
	}
	// Each chat's activity is kept with its row for the history lane.
	var newest, oldest string
	if err := db.QueryRow(`SELECT activity FROM sync_chat WHERE chat_key = ?`, thirdChat.Key()).Scan(&newest); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT activity FROM sync_chat WHERE chat_key = ?`, otherChat.Key()).Scan(&oldest); err != nil {
		t.Fatal(err)
	}
	if newest == "" || oldest == "" || newest <= oldest {
		t.Fatalf("activity keys %q and %q are not in time order", newest, oldest)
	}
}

func TestTheHistoryLaneTakesTheNewestChatFirstAndAChatsRunsInPlanOrder(t *testing.T) {
	db, _ := openTestStore(t)
	ctx := context.Background()
	q, c := queue{db: db}, chats{db: db}
	now := time.Date(2026, 10, 17, 9, 0, 0, 0, time.UTC)
	scopes := []localmatrix.ChatScope{testChat, otherChat, thirdChat}
	// Queued in the order a first chat's two runs, a second chat and a third chat were planned.
	activity := map[string]string{testChat.Key(): "2026-10-05", otherChat.Key(): "2026-10-09", thirdChat.Key(): "2026-10-01"}
	for _, scope := range scopes {
		if _, err := c.ensure(ctx, scope); err != nil {
			t.Fatal(err)
		}
		if err := c.setActivity(ctx, scope.Key(), activity[scope.Key()]); err != nil {
			t.Fatal(err)
		}
	}
	txn, _ := db.BeginTx(ctx, nil)
	for _, add := range []struct {
		scope localmatrix.ChatScope
		key   string
	}{{testChat, "h:a1"}, {testChat, "h:a2"}, {otherChat, "h:b1"}, {thirdChat, "h:c1"}} {
		if err := q.enqueue(ctx, txn, kindHistory, add.scope.Key(), add.key, historyPayload{}, now); err != nil {
			t.Fatal(err)
		}
	}
	// A live window of the oldest chat is not the history lane's, and goes in plan order.
	if err := q.enqueue(ctx, txn, kindWindow, thirdChat.Key(), "w:c", windowPayload{}, now); err != nil {
		t.Fatal(err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	var order []string
	for {
		next, _, err := q.next(ctx, historyLane, now)
		if err != nil {
			t.Fatal(err)
		}
		if next == nil {
			break
		}
		order = append(order, next.Key)
		if err := q.finish(ctx, next.ID, "done"); err != nil {
			t.Fatal(err)
		}
	}
	// The second chat (newest) first, then the first chat's runs oldest first, then the third.
	if want := []string{"h:b1", "h:a1", "h:a2", "h:c1"}; !slices.Equal(order, want) {
		t.Fatalf("history lane order %v, want %v", order, want)
	}
	live, _, err := q.next(ctx, liveLane, now)
	if err != nil || live == nil || live.Key != "w:c" {
		t.Fatalf("live lane next = %+v, %v", live, err)
	}
}

func TestAPausedHistoryParksOnlyTheHistoryAndLiveWindowsGoOn(t *testing.T) {
	db, store := openTestStore(t)
	start := time.Now().Add(-time.Hour).UTC()
	saveBacklog(t, store, testChat, backlogSize, start)
	clock := newFakeClock(time.Now().Add(time.Hour))
	now := clock.Now()
	api := newFakeAPI(t, clock)
	// The Space's period ends in six hours (BP-04).
	wait := 6 * time.Hour
	api.historyPaused[testChat.Key()] = wait
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return historyPausedOf(service) == 1 })
	status, err := service.Status(context.Background())
	if err != nil || status.NotEntitled != 0 || status.QuotaExhausted != 0 {
		t.Fatalf("a paused history counted as parked chat: %+v, %v", status, err)
	}
	// The chat is not parked: only its history item waits, until the period's end.
	var eligibleAfter, historyAfter int64
	if err := db.QueryRow(`SELECT eligible_after, history_after FROM sync_chat WHERE chat_key = ?`, testChat.Key()).
		Scan(&eligibleAfter, &historyAfter); err != nil || eligibleAfter != 0 || historyAfter != millis(now.Add(wait)) {
		t.Fatalf("eligible after %d, history after %d (want 0 and %d): %v", eligibleAfter, historyAfter, millis(now.Add(wait)), err)
	}
	var nextAttempt int64
	if err := db.QueryRow(`SELECT next_attempt_at FROM sync_queue WHERE kind = 'history_run'`).Scan(&nextAttempt); err != nil ||
		nextAttempt != millis(now.Add(wait)) {
		t.Fatalf("history item next attempt %d, want %d: %v", nextAttempt, millis(now.Add(wait)), err)
	}
	// No lock is held for a paused import, so another device may take the chat.
	awaitStatus(t, hints, func() bool { return service.locks.count() == 0 })

	// A new message of the chat is a live window, and it syncs while the history waits, without asking about the run again.
	runs := api.count("POST " + chatPath(testChat.Key(), "/history-runs"))
	saveMessage(t, store, "live-1", time.Now(), "live message")
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && service.locks.count() == 0 })
	if texts := streamedTexts(api); !slices.Equal(texts, []string{"live message"}) {
		t.Fatalf("streamed %v while the history was paused", texts)
	}
	if now := api.count("POST " + chatPath(testChat.Key(), "/history-runs")); now != runs {
		t.Fatalf("the paused history was asked about again: %d requests, was %d", now, runs)
	}
	if got := historyKeys(t, db, "queued"); len(got) != 1 {
		t.Fatalf("queued history items %v", got)
	}

	// The change feed says the Space continued (or the member resumed): the hint ends the pause at once.
	api.mu.Lock()
	delete(api.historyPaused, testChat.Key())
	api.mu.Unlock()
	if err := service.Resume(); err != nil {
		t.Fatal(err)
	}
	awaitStatus(t, hints, func() bool {
		return itemsIn(t, db, "done") == 2 && historyPausedOf(service) == 0 && service.locks.count() == 0
	})
	if !clock.Now().Equal(now) {
		t.Fatalf("the clock moved %v: the history waited for its recheck", clock.Now().Sub(now))
	}
	if len(streamedTexts(api)) != backlogSize+1 {
		t.Fatalf("streamed %d messages, want the history's %d and the live one", len(streamedTexts(api)), backlogSize)
	}
}

func TestAHistoryJobTheAPIGivesNoMachineWhilePausedParksItsChatsHistoryAndResumesAtThePeriodsEnd(t *testing.T) {
	db, store := openTestStore(t)
	saveBacklog(t, store, testChat, backlogSize, time.Now().Add(-time.Hour).UTC())
	clock := newFakeClock(time.Now().Add(time.Hour))
	start := clock.Now()
	api := newFakeAPI(t, clock)
	// The run was accepted, then the member paused: its job's stream ticket is refused as paused.
	wait := 90 * time.Minute
	api.pausedTickets[testChat.Key()] = wait
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return historyPausedOf(service) == 1 && service.locks.count() == 0 })
	// The lane is free: nothing waits in the ticket loop for two hours behind the paused job.
	tickets := api.count("POST /v2/jobs/job-1/stream-ticket")
	if tickets != 1 {
		t.Fatalf("%d ticket requests, want one: the device waits instead of asking again", tickets)
	}
	// The run was asked for once, and nothing asks again while it is parked.
	api.mu.Lock()
	asked := len(api.histories)
	delete(api.pausedTickets, testChat.Key())
	api.mu.Unlock()
	if asked != 1 {
		t.Fatalf("%d run requests while parked, want the first alone", asked)
	}
	// The period ends without the feed saying anything: the lane sleeps until then, and once the time comes the
	// history asks again and the run (found again) streams. One step to the period's end: a lock held meanwhile would
	// expire on the fake clock and be asked for again, which is not what this checks.
	// (The queue keeps times in milliseconds, so the lane's timer is for the millisecond the item is due.)
	due := time.UnixMilli(millis(start.Add(wait)))
	waitUntil(t, func() bool { return clock.hasWaiter(due) })
	clock.Advance(wait)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && service.locks.count() == 0 })
	if got := len(api.histories); got != 2 {
		t.Fatalf("%d run requests, want the first and the one at the period's end", got)
	}
}
