package sync

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func TestRememberRequestsAreLearnedAtStartAndOnResumeAndTheirWindowsStreamed(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 5, setup: func(api *fakeAPI) {
		api.addRemember("r1", testChat, "m3")
	}})
	// The live window of the five messages and the remember window of m3.
	rig.awaitDone(2)
	jobs := rig.api.rememberJobs()
	if len(jobs) != 1 || !jobs[0].Finished || len(jobs[0].Windows) != 1 ||
		!slices.Equal(jobs[0].Windows[0], textsOf("text 0", "text 1", "text 2", "text 3")) {
		t.Fatalf("remember jobs = %+v", jobs)
	}
	if remember, live := rig.api.windowPosts(); remember != 1 || live != 1 {
		t.Fatalf("windows requested: %d remember, %d live", remember, live)
	}
	if state, attempts := rig.item("remember:r1"); state != "done" || attempts != 0 {
		t.Fatalf("remember item = %s after %d attempts", state, attempts)
	}

	// A request made later is learned when the app says so, without a timer.
	rig.api.addRemember("r2", testChat, "m1")
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	rig.awaitDone(3)
	jobs = rig.api.rememberJobs()
	if len(jobs) != 2 || !slices.Equal(jobs[1].Windows[0], textsOf("text 0", "text 1")) {
		t.Fatalf("remember jobs = %+v", jobs)
	}
	if lists := rig.listed(); lists != 2 {
		t.Fatalf("the list was read %d times: at the start and on the hint", lists)
	}
	status, err := rig.service.Status(context.Background())
	if err != nil || status.Synced != 3 || status.Queued != 0 || status.Failed != 0 {
		t.Fatalf("status = %+v, %v", status, err)
	}
}

func TestARememberWindowIsNotNarrowedToTheMessagesTheTenantAlreadyHolds(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 3, setup: func(api *fakeAPI) {
		api.held[sourceKey{MessageID: "m2", Revision: originalRevision}] = true
	}})
	rig.awaitDone(1)
	// The live window left out the message another device uploaded.
	if texts := streamedTexts(rig.api); !slices.Equal(texts, []string{"text 0", "text 1"}) {
		t.Fatalf("live window streamed %v", texts)
	}
	rig.api.addRemember("r1", testChat, "m2")
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	rig.awaitDone(2)
	jobs := rig.api.rememberJobs()
	if len(jobs) != 1 || len(jobs[0].Windows) != 1 || !slices.Equal(jobs[0].Windows[0], textsOf("text 0", "text 1", "text 2")) {
		t.Fatalf("remember window = %+v", jobs)
	}
	// Only the live window asked which messages the tenant holds.
	if asked := rig.api.count("POST " + chatPath(testChat.Key(), "/source-status")); asked != 1 {
		t.Fatalf("source status asked %d times", asked)
	}
}

func TestARememberRequestIsStreamedWhileLiveAndHistoryWorkAreBlocked(t *testing.T) {
	var release func()
	rig := startRememberWith(t, rememberOptions{saved: 3,
		prepare: func(t *testing.T, store *localmatrix.Store) {
			// A backlog of 130 messages in another chat is a history run.
			sent := time.Now().Add(-time.Hour).UTC()
			for index := range 130 {
				saveMessageIn(t, store, otherChat, fmt.Sprintf("o%d", index), sent.Add(time.Duration(index)*time.Second),
					fmt.Sprintf("other %d", index))
			}
		},
		setup: func(api *fakeAPI) { release = api.gateJobs("window", "history") },
	})
	t.Cleanup(release)
	held := awaitHeld(t, rig.api, 2)
	slices.Sort(held)
	if !slices.Equal(held, []string{"history", "window"}) {
		t.Fatalf("held workers = %v", held)
	}

	// The live window of this very chat is streaming, and so is a history
	// run: the user's request neither waits for them nor for the chat's lock.
	rig.api.addRemember("r1", testChat, "m1")
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	awaitStatus(t, rig.hints, func() bool { return itemsIn(t, rig.db, "done") == 1 })
	if texts := streamedTexts(rig.api); !slices.Equal(texts, []string{"text 0", "text 1"}) {
		t.Fatalf("streamed while blocked: %v", texts)
	}
	if jobs := rig.api.rememberJobs(); len(jobs) != 1 || !jobs[0].Finished {
		t.Fatalf("remember jobs = %+v", jobs)
	}
	if rig.service.locks.count() != 2 {
		t.Fatalf("the chats' locks held = %d; the live and history items still hold theirs", rig.service.locks.count())
	}
	release()
	rig.awaitDone(3)
}

func TestARememberRequestTheAPIClosedEndsWithoutRetry(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 3, setup: func(api *fakeAPI) {
		api.addRemember("r1", testChat, "m1")
		api.refuse("r1", "remember_unavailable")
	}})
	// The live window and the remember item both finish.
	rig.awaitDone(2)
	if state, attempts := rig.item("remember:r1"); state != "done" || attempts != 0 {
		t.Fatalf("remember item = %s after %d attempts", state, attempts)
	}
	// The request is listed again, as the API enqueued no window for it: it is not worked again.
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	rig.afterFetches(2)
	if remember, _ := rig.api.windowPosts(); remember != 1 || len(rig.api.rememberJobs()) != 0 {
		t.Fatalf("remember windows requested %d times, jobs %v", remember, rig.api.rememberJobs())
	}
	if itemsIn(t, rig.db, "queued") != 0 || itemsIn(t, rig.db, "failed") != 0 {
		t.Fatal("the closed request left a queued or failed item")
	}
}

func TestANotEntitledRememberWindowParksUntilTheAppsHint(t *testing.T) {
	rig := startRemember(t, 3)
	rig.awaitDone(1)
	start := rig.clock.Now()
	rig.api.refuse("r1", "not_entitled")
	rig.api.addRemember("r1", testChat, "m1")
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	awaitStatus(t, rig.hints, func() bool { return notEntitledOf(rig.service) == 1 && parkedItems(t, rig.db) == 1 })
	if state, attempts := rig.item("remember:r1"); state != "queued" || attempts != 0 {
		t.Fatalf("parked remember item = %s after %d attempts", state, attempts)
	}
	if status, err := rig.service.Status(context.Background()); err != nil || status.Queued != 1 || status.NotEntitled != 1 {
		t.Fatalf("status = %+v, %v", status, err)
	}

	// The chat is funded and this phone says so: the item runs at once, not at the hour's recheck.
	rig.api.refuse("r1", "")
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	rig.awaitDone(2)
	if !rig.clock.Now().Equal(start) {
		t.Fatalf("the clock moved %v", rig.clock.Now().Sub(start))
	}
	jobs := rig.api.rememberJobs()
	if len(jobs) != 1 || !slices.Equal(jobs[0].Windows[0], textsOf("text 0", "text 1")) {
		t.Fatalf("remember jobs = %+v", jobs)
	}
	if remember, _ := rig.api.windowPosts(); remember != 2 {
		t.Fatalf("remember windows requested %d times", remember)
	}
}

func TestARememberItemHoldsNoMessageTextAndARestartResumesItFromTheQueue(t *testing.T) {
	var release func()
	rig := startRememberWith(t, rememberOptions{saved: 3,
		text: func(index int) string { return fmt.Sprintf("%s %d", messageText, index) },
		setup: func(api *fakeAPI) {
			api.addRemember("r1", testChat, "m1")
			release = api.gateJobs("remember")
		},
	})
	t.Cleanup(release)
	// The item's job is enqueued and its stream is held half way.
	awaitHeld(t, rig.api, 1)
	rows, err := rig.db.Query(`SELECT idempotency_key, payload FROM sync_queue`)
	if err != nil {
		t.Fatal(err)
	}
	payloads := map[string]string{}
	for rows.Next() {
		var key, payload string
		if err := rows.Scan(&key, &payload); err != nil {
			t.Fatal(err)
		}
		payloads[key] = payload
		for _, fragment := range append(messageFragments, "text") {
			if strings.Contains(payload, fragment) {
				t.Errorf("queue row %s holds message text %q: %s", key, fragment, payload)
			}
		}
	}
	if err := rows.Close(); err != nil {
		t.Fatal(err)
	}
	var held rememberPayload
	if err := json.Unmarshal([]byte(payloads["remember:r1"]), &held); err != nil || held.RequestID != "r1" ||
		held.SourceMessageID != "m1" || held.JobID == "" || held.Descriptor.MessageCount != 2 || held.Identity == "" {
		t.Fatalf("remember payload = %+v, %v", held, err)
	}

	rig.service.Stop()
	if state, attempts := rig.item("remember:r1"); state != "queued" || attempts != 0 {
		t.Fatalf("remember item after the stop = %s after %d attempts", state, attempts)
	}
	release()
	cfg := testConfig(rig.db, rig.api, rig.clock)
	cfg.Limits.SuggestContext = 8
	second, hints := startTestService(t, cfg, rig.store)
	awaitStatus(t, hints, func() bool {
		return itemsIn(t, rig.db, "done") == 2 && second.locks.count() == 0
	})
	jobs := rig.api.rememberJobs()
	if len(jobs) != 1 || !jobs[0].Finished || len(jobs[0].Windows) != 1 || len(jobs[0].Windows[0]) != 2 {
		t.Fatalf("the job after the restart = %+v", jobs)
	}
	var queued int
	if err := rig.db.QueryRow(`SELECT count(*) FROM sync_queue WHERE idempotency_key = 'remember:r1'`).Scan(&queued); err != nil || queued != 1 {
		t.Fatalf("remember rows = %d, %v", queued, err)
	}
}

func TestRequestsForChatsThisServiceDoesNotHaveAreIgnored(t *testing.T) {
	instagram := localmatrix.ChatScope{Network: "instagram", AccountID: "ig-account", PortalID: "ig-chat"}
	var logged logRecorder
	rig := startRememberWith(t, rememberOptions{saved: 3,
		prepare: func(t *testing.T, store *localmatrix.Store) {
			saveMessageIn(t, store, instagram, "i0", time.Now().Add(-time.Hour), "other network")
		},
		setup: func(api *fakeAPI) {
			api.addRememberFor("r-network", instagram.Key(), "i0")
			api.addRememberFor("r-unknown", strings.Repeat("ab", 32), "m0")
			api.addRememberFor("r-no-message", testChat.Key(), "")
			api.addRemember("r-ours", testChat, "m1")
		},
		config: func(cfg *Config) { cfg.Log = logged.log },
	})
	rig.awaitDone(2)
	var remembered int
	if err := rig.db.QueryRow(`SELECT count(*) FROM sync_queue WHERE idempotency_key LIKE 'remember:%'`).Scan(&remembered); err != nil ||
		remembered != 1 {
		t.Fatalf("remember items = %d, %v", remembered, err)
	}
	if remember, _ := rig.api.windowPosts(); remember != 1 {
		t.Fatalf("remember windows requested %d times", remember)
	}
	rig.service.Stop()
	ignored := 0
	for _, line := range logged.snapshot() {
		if line.event == "sync.remember_ignored" {
			ignored += line.fields["count"].(int)
		}
	}
	if ignored != 3 {
		t.Fatalf("ignored %d requests", ignored)
	}
}

func TestAMessageNotOnThisDeviceEndsItsRememberItemWithoutAnUpload(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 2, setup: func(api *fakeAPI) {
		api.addRemember("r1", testChat, "gone")
	}})
	rig.awaitDone(2)
	if state, _ := rig.item("remember:r1"); state != "done" {
		t.Fatalf("remember item = %s", state)
	}
	if remember, _ := rig.api.windowPosts(); remember != 0 {
		t.Fatalf("a message not on this device was uploaded %d times", remember)
	}
}

func TestResumeDoesNotWaitForTheListOfRequests(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 1, setup: func(api *fakeAPI) {
		api.remember.listGate, api.remember.listStarted = make(chan struct{}), make(chan struct{}, 1)
		api.addRemember("r1", testChat, "m0")
	}})
	t.Cleanup(func() { closeOnce(rig.api.remember.listGate) })
	select {
	case <-rig.api.remember.listStarted:
	case <-time.After(15 * time.Second):
		t.Fatal("the service never asked for the list")
	}
	returned := make(chan error, 1)
	go func() { returned <- rig.service.Resume() }()
	select {
	case err := <-returned:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Resume waited for the slow list")
	}
	// The slow list then arrives and its request is worked.
	closeOnce(rig.api.remember.listGate)
	rig.awaitDone(2)
	if jobs := rig.api.rememberJobs(); len(jobs) != 1 || !jobs[0].Finished {
		t.Fatalf("remember jobs = %+v", jobs)
	}
}

func TestAFailedListIsReadAgainAfterABackoffOrAtTheNextHint(t *testing.T) {
	rig := startRememberWith(t, rememberOptions{saved: 1, setup: func(api *fakeAPI) { api.remember.listKind = "unreadable" }})
	waitUntil(t, func() bool { return rig.listed() == 1 && rig.clock.hasWaiter(rig.clock.Now().Add(retryBase)) })
	// It waits for its backoff; it does not ask in a loop.
	time.Sleep(50 * time.Millisecond)
	if rig.listed() != 1 {
		t.Fatalf("the list was asked %d times before its backoff passed", rig.listed())
	}
	rig.clock.Advance(retryBase)
	waitUntil(t, func() bool { return rig.listed() == 2 && rig.clock.hasWaiter(rig.clock.Now().Add(backoff(1))) })
	// A hint from the app asks at once, whatever the backoff.
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, func() bool { return rig.listed() == 3 })
	// Once the API answers, the request is worked.
	rig.api.mu.Lock()
	rig.api.remember.listKind = ""
	rig.api.mu.Unlock()
	rig.api.addRemember("r1", testChat, "m0")
	if err := rig.service.Resume(); err != nil {
		t.Fatal(err)
	}
	rig.awaitDone(2)
}

func TestARememberItemHasItsOwnLane(t *testing.T) {
	ctx := context.Background()
	db, _ := openTestStore(t)
	q := queue{db: db}
	now := time.Date(2026, 10, 17, 9, 0, 0, 0, time.UTC)
	txn, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := q.enqueue(ctx, txn, kindWindow, testChat.Key(), "window:a", windowPayload{Identity: "a"}, now); err != nil {
		t.Fatal(err)
	}
	added, err := q.enqueueOnce(ctx, txn, kindRemember, testChat.Key(), rememberKey("r1"), rememberPayload{RequestID: "r1"}, now)
	if err != nil || !added {
		t.Fatalf("remember item added = %v, %v", added, err)
	}
	if again, err := q.enqueueOnce(ctx, txn, kindRemember, testChat.Key(), rememberKey("r1"), rememberPayload{RequestID: "r1"}, now); err != nil || again {
		t.Fatalf("the same request queued twice: %v, %v", again, err)
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	live, _, err := q.next(ctx, liveLane, now)
	if err != nil || live == nil || live.Kind != kindWindow || live.Key != "window:a" {
		t.Fatalf("live lane took %+v, %v", live, err)
	}
	var stored string
	if err := db.QueryRowContext(ctx, `SELECT kind FROM sync_queue WHERE idempotency_key = ?`, rememberKey("r1")).Scan(&stored); err != nil || stored != "remember" {
		t.Fatalf("the remember item is stored as kind %q, %v; want its own", stored, err)
	}
	remember, _, err := q.next(ctx, rememberLane, now)
	if err != nil || remember == nil || remember.Kind != kindRemember || remember.Key != "remember:r1" {
		t.Fatalf("remember lane took %+v, %v", remember, err)
	}
	if history, _, err := q.next(ctx, historyLane, now); err != nil || history != nil {
		t.Fatalf("history lane took %+v, %v", history, err)
	}
	if err := q.finish(ctx, live.ID, "done"); err != nil {
		t.Fatal(err)
	}
	if other, _, err := q.next(ctx, liveLane, now); err != nil || other != nil {
		t.Fatalf("the live lane took the remember item %+v, %v", other, err)
	}
	if key := rememberKey(strings.Repeat("x", 300)); len(key) > 160 || !strings.HasPrefix(key, rememberKeyPrefix) {
		t.Fatalf("long request id key = %s", key)
	}
}
