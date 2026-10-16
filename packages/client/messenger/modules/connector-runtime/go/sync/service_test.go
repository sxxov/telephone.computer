package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// startTestService starts a service whose status hints the test can wait on.
func startTestService(t *testing.T, cfg Config, store *localmatrix.Store) (*Service, chan struct{}) {
	t.Helper()
	hints := make(chan struct{}, 1)
	cfg.OnStatus = func() { signal(hints) }
	service, err := Start(cfg)
	if err != nil {
		t.Fatal(err)
	}
	store.SetChangeNotifier(func(change localmatrix.LocalChange) { service.Notify(change.ChatKey) })
	t.Cleanup(func() {
		store.SetChangeNotifier(nil)
		service.Stop()
	})
	return service, hints
}

// awaitStatus waits on status hints until condition holds.
func awaitStatus(t *testing.T, hints chan struct{}, condition func() bool) {
	t.Helper()
	awaitStatusWithin(t, hints, 15*time.Second, condition)
}

func awaitStatusWithin(t *testing.T, hints chan struct{}, limit time.Duration, condition func() bool) {
	t.Helper()
	deadline := time.After(limit)
	for !condition() {
		select {
		case <-hints:
		case <-deadline:
			t.Fatal("status condition not met in time")
		}
	}
}

// advanceUntil moves the clock a step whenever something waits on it, until
// condition holds: time passes only while the service is idle.
func advanceUntil(t *testing.T, clock *fakeClock, step time.Duration, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatal("condition not met in time")
		}
		if clock.waiting() {
			clock.Advance(step)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func itemsIn(t *testing.T, db *sql.DB, state string) int {
	t.Helper()
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM sync_queue WHERE state = ?`, state).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func (f *fakeAPI) received() [][]map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	var all [][]map[string]any
	for index := 1; index <= len(f.jobs); index++ {
		if job := f.jobs[fmt.Sprintf("job-%d", index)]; job != nil {
			all = append(all, job.received...)
		}
	}
	return all
}

func (f *fakeAPI) count(request string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	count := 0
	for _, made := range f.requests {
		if made == request {
			count++
		}
	}
	return count
}

func TestALiveWindowSyncsOnceAndARestartPlansOnlyNewMessages(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour).UTC()
	for index := range 3 {
		saveMessage(t, store, fmt.Sprintf("m%d", index), sent.Add(time.Duration(index)*time.Second), fmt.Sprintf("text %d", index))
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	release := "DELETE " + chatPath(testChat.Key(), "/upload-lock")
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && api.count(release) == 1 })
	windows := api.received()
	if len(windows) != 1 || len(windows[0]) != 3 || windows[0][0]["kind"] != "message" || windows[0][2]["text"] != "text 2" {
		t.Fatalf("streamed windows = %v", windows)
	}
	key := testChat.Key()
	for _, request := range []string{"PUT /v2/chats", "POST " + chatPath(key, "/upload-lock"), "POST " + chatPath(key, "/windows"),
		"POST /v2/jobs/job-1/stream-ticket", "DELETE " + chatPath(key, "/upload-lock")} {
		if api.count(request) != 1 {
			t.Fatalf("%s made %d times: %v", request, api.count(request), api.requests)
		}
	}
	status, err := service.Status(context.Background())
	if err != nil || status.State != "running" || status.Synced != 1 || status.Queued != 0 || status.LastSyncedAt.IsZero() {
		t.Fatalf("status = %+v, %v", status, err)
	}
	service.Stop()
	store.SetChangeNotifier(nil)

	_, hints = startTestService(t, testConfig(db, api, clock), store)
	saveMessage(t, store, "m3", sent.Add(time.Minute), "after restart")
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 2 && api.count(release) == 2 })
	windows = api.received()
	if len(windows) != 2 || len(windows[1]) != 1 || windows[1][0]["text"] != "after restart" {
		t.Fatalf("after restart the windows are %v", windows)
	}
}

func TestAQueuedJobIsStreamedAfterTheServersRetryAfter(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.queuedTickets = 2
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	for queued := 2; queued > 0; queued-- {
		// The lane waits the 7 s the server asked for, by the device's clock.
		waitUntil(t, func() bool {
			api.mu.Lock()
			answered := api.queuedTickets == queued-1
			api.mu.Unlock()
			return answered && clock.hasWaiter(clock.Now().Add(7*time.Second))
		})
		clock.Advance(7 * time.Second)
	}
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
	if tickets := api.count("POST /v2/jobs/job-1/stream-ticket"); tickets != 3 {
		t.Fatalf("ticket requests = %d", tickets)
	}
	_ = service
}

func TestASecondDevicesLockMakesThisDeviceWaitThenSync(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.otherDevice[testChat.Key()] = true
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool {
		status, _ := service.Status(context.Background())
		return status.WaitingForLock == 1
	})
	if api.count("POST "+chatPath(testChat.Key(), "/windows")) != 0 {
		t.Fatal("a window was enqueued while another device held the lock")
	}
	api.mu.Lock()
	api.otherDevice[testChat.Key()] = false
	api.mu.Unlock()
	// The lock answer said 5 s by the server's clock, whose Date header has
	// whole seconds, so the device waits at most a second longer.
	advanceUntil(t, clock, 6*time.Second, func() bool { return itemsIn(t, db, "done") == 1 })
	if status, _ := service.Status(context.Background()); status.WaitingForLock != 0 {
		t.Fatalf("still waiting: %+v", status)
	}
}

func TestAChatNoGroupFundsIsNotPlannedAgainUntilItsRecheck(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.notEntitled[testChat.Key()] = true
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool {
		status, _ := service.Status(context.Background())
		return status.NotEntitled == 1
	})
	saveMessage(t, store, "m1", time.Now().Add(-time.Hour), "more")
	var planned int64
	if err := db.QueryRow(`SELECT planned_through FROM sync_chat`).Scan(&planned); err != nil || planned != 1 {
		t.Fatalf("planned through %d, %v", planned, err)
	}
	if itemsIn(t, db, "queued") != 1 || api.count("POST "+chatPath(testChat.Key(), "/windows")) != 0 {
		t.Fatal("work for a chat no group funds went further")
	}
}

func stateOf(service *Service) string {
	status, _ := service.Status(context.Background())
	return status.State
}

func TestAServiceHaltedForAnUnregisteredPhoneSyncsOnceTheAppSaysItRegistered(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.unregisteredDevice = true
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return stateOf(service) == "device_unregistered" })
	// Halted, it arms no timer: it asks the API nothing more until the hint.
	if clock.waiting() || api.count("PUT /v2/chats") != 1 {
		t.Fatalf("a halted service polls: timer %v, registrations %d", clock.waiting(), api.count("PUT /v2/chats"))
	}
	api.mu.Lock()
	api.unregisteredDevice = false
	api.mu.Unlock()
	service.Resume()
	if state := stateOf(service); state != "running" {
		t.Fatalf("state after the hint = %s", state)
	}
	release := "DELETE " + chatPath(testChat.Key(), "/upload-lock")
	advanceUntil(t, clock, time.Second, func() bool { return itemsIn(t, db, "done") == 1 && api.count(release) == 1 })
	if windows := api.received(); len(windows) != 1 || windows[0][0]["text"] != "hello" {
		t.Fatalf("streamed windows = %v", windows)
	}
}

func TestResumeLeavesASignedOutServiceToANewStart(t *testing.T) {
	db, store := openTestStore(t)
	saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	cfg := testConfig(db, api, clock)
	cfg.Session = "session=ended"
	service, hints := startTestService(t, cfg, store)
	awaitStatus(t, hints, func() bool { return stateOf(service) == "signed_out" })
	service.Resume()
	if state := stateOf(service); state != "signed_out" {
		t.Fatalf("state after the hint = %s", state)
	}
}

func TestHistoryRunStreamsTheWindowsItsWorkerAsksForAndAnswersUnavailable(t *testing.T) {
	db, store := openTestStore(t)
	start := time.Date(2026, 10, 1, 9, 0, 0, 0, time.UTC)
	var removable localmatrix.InboundMessage
	var removableID string
	for index := range 250 {
		message := localmatrix.InboundMessage{Network: testChat.Network, AccountID: testChat.AccountID,
			PortalID: testChat.PortalID, ReceiverID: testChat.AccountID, MessageID: fmt.Sprintf("h%d", index),
			RevisionID: "0", SenderID: "peer", SourceTime: start.Add(time.Duration(index/100) * 24 * time.Hour).Add(time.Duration(index) * time.Second),
			Text: fmt.Sprintf("history %d", index)}
		eventID, err := store.SaveInbound(context.Background(), message)
		if err != nil {
			t.Fatal(err)
		}
		if index == 150 {
			removable, removableID = message, eventID
		}
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.beforeWindow = func(index int) {
		if index == 1 {
			// The source removes a message of window 1 after the run was planned.
			if _, err := store.SaveRemoval(context.Background(), localmatrix.InboundRemoval{Network: removable.Network,
				AccountID: removable.AccountID, PortalID: removable.PortalID, ReceiverID: removable.ReceiverID,
				MessageID: removable.MessageID, MappedEventID: removableID}); err != nil {
				t.Error(err)
			}
		}
	}
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool {
		api.mu.Lock()
		defer api.mu.Unlock()
		return len(api.changes) == 1 && api.jobs["job-1"] != nil && api.jobs["job-1"].finished && itemsIn(t, db, "queued") == 0
	})
	api.mu.Lock()
	defer api.mu.Unlock()
	run := api.jobs["job-1"]
	if run.kind != "history" || len(run.windows) != 3 || run.unavailable != 1 || len(run.received) != 2 ||
		len(run.received[0]) != 100 || len(run.received[1]) != 50 {
		t.Fatalf("history run: %d windows, %d unavailable, %d received", len(run.windows), run.unavailable, len(run.received))
	}
	change := api.changes[0]
	if change["kind"] != "delete_message" || change["sourceMessageId"] != "h150" || change["revision"] != "original" ||
		change["window"] != nil {
		t.Fatalf("delete report = %v", change)
	}
	// The unavailable window's 100 messages are counted apart from the 150 processed (M10).
	coverage, err := ReadCoverage(context.Background(), db)
	if err != nil || coverage != (Coverage{Discovered: 250, Fetched: 250, Processed: 150, Unavailable: 100}) {
		t.Fatalf("coverage = %+v, %v", coverage, err)
	}
}

func insertEdit(t *testing.T, db *sql.DB, messageID, revision, text string, sent time.Time) int64 {
	t.Helper()
	var sequence int64
	if err := db.QueryRow(`UPDATE local_observation_cursor SET last_sequence = last_sequence + 1 WHERE id = 1
		RETURNING last_sequence`).Scan(&sequence); err != nil {
		t.Fatal(err)
	}
	_, err := db.Exec(`INSERT INTO local_event (sequence, event_id, network, account_id, portal_id, receiver_id,
		message_id, part_id, revision_id, sender_id, source_time, observed_at, text, reply_to_id, media_handle)
		VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, 'peer', ?, ?, ?, '', '')`, sequence, "$edit-"+revision,
		testChat.Network, testChat.AccountID, testChat.PortalID, testChat.AccountID, messageID, revision,
		sent.Format(time.RFC3339Nano), sent.Format(time.RFC3339Nano), text)
	if err != nil {
		t.Fatal(err)
	}
	return sequence
}

func TestAnEditIsReportedInOrderAndStreamsTheOriginalWithTheEdit(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour).UTC()
	saveMessage(t, store, "m0", sent, "before")
	saveMessage(t, store, "m1", sent.Add(time.Second), "other")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
	editSequence := insertEdit(t, db, "m0", "rev-2", "after", sent.Add(time.Minute))
	service.Notify(testChat.Key())
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 3 && service.locks.count() == 0 })
	api.mu.Lock()
	defer api.mu.Unlock()
	if len(api.changes) != 1 {
		t.Fatalf("source changes = %v", api.changes)
	}
	change := api.changes[0]
	window, _ := change["window"].(map[string]any)
	if change["kind"] != "edit" || change["revision"] != "rev-2" || change["revisionOrder"] != float64(editSequence) ||
		window["fromSeq"] != float64(1) || window["throughSeq"] != float64(editSequence) || window["messageCount"] != float64(2) {
		t.Fatalf("edit report = %v", change)
	}
	var edit *fakeJob
	for _, job := range api.jobs {
		if job.kind == "edit" {
			edit = job
		}
	}
	if edit == nil || len(edit.received) != 1 || len(edit.received[0]) != 2 ||
		edit.received[0][0]["kind"] != "message" || edit.received[0][1]["kind"] != "edit" || edit.received[0][1]["text"] != "after" {
		t.Fatalf("edit job streamed %v", edit)
	}
}

func TestContextCallsAreAnsweredFromTheLocalDatabaseWithinTheirBudget(t *testing.T) {
	for _, slow := range []bool{false, true} {
		t.Run(map[bool]string{false: "answered", true: "too slow"}[slow], func(t *testing.T) {
			db, store := openTestStore(t)
			saveMessage(t, store, "m0", time.Now().Add(-time.Hour), "hello")
			clock := newFakeClock(time.Now().Add(time.Hour))
			api := newFakeAPI(t, clock)
			api.contextQuery = json.RawMessage(`{"kind":"ids"}`)
			cfg := testConfig(db, api, clock)
			cfg.Limits.ContextCallMS = 100
			var asked []string
			cfg.Context = func(ctx context.Context, accountID string, query []byte) ([]byte, error) {
				asked = append(asked, accountID+" "+string(query))
				if slow {
					<-ctx.Done()
					return nil, ctx.Err()
				}
				return []byte(`{"kind":"ids","status":"ok"}`), nil
			}
			_, hints := startTestService(t, cfg, store)
			awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 })
			reply := <-api.contextReply
			if !slices.Equal(asked, []string{`account-a {"kind":"ids"}`}) {
				t.Fatalf("asked %v", asked)
			}
			if slow != (reply == nil) || (!slow && string(reply) != `{"kind":"ids","status":"ok"}`) {
				t.Fatalf("reply = %s", reply)
			}
		})
	}
}
