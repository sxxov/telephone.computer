package sync

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	stdsync "sync"
	"sync/atomic"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// historyRig is a service whose chat app link and source history tables the
// test moves, with the chats it saves counted as local chats.
type historyRig struct {
	db      *sql.DB
	store   *localmatrix.Store
	clock   *fakeClock
	api     *fakeAPI
	service *Service
	hints   chan struct{}
	linked  atomic.Bool
	mu      stdsync.Mutex
	source  SourceHistory
	saved   int
}

func startHistoryRig(t *testing.T) *historyRig {
	t.Helper()
	db, store := openTestStore(t)
	// Windows are not due yet, so the queue leaves the chats alone.
	clock := newFakeClock(time.Now().Add(-time.Minute))
	rig := &historyRig{db: db, store: store, clock: clock, api: newFakeAPI(t, clock)}
	rig.linked.Store(true)
	cfg := testConfig(db, rig.api, clock)
	cfg.Linked = func(context.Context) (bool, error) { return rig.linked.Load(), nil }
	cfg.SourceHistory = func(context.Context) (SourceHistory, error) {
		rig.mu.Lock()
		defer rig.mu.Unlock()
		return rig.source, nil
	}
	rig.service, rig.hints = startTestService(t, cfg, store)
	return rig
}

// move sets what the source's tables hold and runs the checklist.
func (rig *historyRig) move(source SourceHistory) {
	rig.mu.Lock()
	rig.source = source
	rig.mu.Unlock()
	if err := rig.service.Resume(); err != nil {
		panic(err)
	}
}

// saveChats saves one message in each of n more chats.
func (rig *historyRig) saveChats(t *testing.T, n int) {
	t.Helper()
	for range n {
		rig.saved++
		saveChat(t, rig.store, fmt.Sprintf("history-%04d", rig.saved), "m0", time.Now().Add(-time.Hour))
	}
}

func (rig *historyRig) history(t *testing.T) Fact {
	t.Helper()
	return readFacts(t, rig.db, rig.clock)[FactHistoryReceived]
}

// awaitCount waits for the history fact to report value of the count.
func (rig *historyRig) awaitCount(t *testing.T, name string, value int64) {
	t.Helper()
	awaitStatus(t, rig.hints, func() bool { return countOf(rig.history(t), name) == value })
}

func countOf(fact Fact, name string) int64 {
	for _, count := range fact.Counts {
		if count.Name == name {
			return count.Value
		}
	}
	return -1
}

// The history fact follows what the phone sends, from the source's tables and
// the chats the local database holds: waiting for the phone, receiving,
// creating chats, done. Once done it stays done, with the counts it finished
// at, until the chat app is unlinked.
func TestHistoryMovesThroughItsPhasesAndStaysDone(t *testing.T) {
	rig := startHistoryRig(t)
	fact := awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryWaitingForPhone)
	if fact.Budget != setupBudgetHistoryStart || len(fact.Counts) != 5 || countOf(fact, "conversations") != 0 {
		t.Fatalf("history before the phone sent anything = %+v", fact)
	}
	rig.move(SourceHistory{Queued: 2})
	awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryReceiving)
	// Every conversation is stored and none is a chat yet: the connector waits for the last chunk.
	rig.move(SourceHistory{Received: 300, Unbridged: 300})
	rig.awaitCount(t, "conversations", 300)
	fact = rig.history(t)
	if fact.Code != HistoryReceiving || countOf(fact, "conversations") != 300 || countOf(fact, "chats") != 0 || fact.Budget != setupBudgetHistory {
		t.Fatalf("history with 300 conversations received = %+v", fact)
	}
	rig.saveChats(t, 120)
	rig.move(SourceHistory{Received: 300, Unbridged: 180})
	fact = awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryCreatingChats)
	rig.awaitCount(t, "chats", 120)
	fact = rig.history(t)
	if countOf(fact, "conversations") != 300 || countOf(fact, "chats") != 120 || countOf(fact, "messages") != 120 {
		t.Fatalf("history creating chats = %+v", fact)
	}
	rig.move(SourceHistory{Received: 300, Unbridged: 0})
	fact = awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateDone, "")
	if fact.Budget != 0 || fact.Stuck || countOf(fact, "chats") != 120 {
		t.Fatalf("history done = %+v", fact)
	}
	// Later messages are live sync, not history: the counts stay where it finished.
	rig.saveChats(t, 5)
	rig.move(SourceHistory{Received: 305, Unbridged: 0})
	passes := 0
	waitUntil(t, func() bool {
		passes++
		return passes > 5
	})
	if later := rig.history(t); later.State != StateDone || countOf(later, "chats") != 120 || !later.Since.Equal(fact.Since) {
		t.Fatalf("history after live messages = %+v", later)
	}
	// Unlinked, the chat app has no history to wait for.
	rig.linked.Store(false)
	rig.move(SourceHistory{})
	awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, codeNotLinked)
	awaitFact(t, rig.hints, rig.db, rig.clock, FactChatAppLinked, StateNeedsUser, codeLinkChatApp)
}

// A history that stops is stuck once its budget passes without a count
// moving; one that moves is not, however long it takes.
func TestHistoryIsStuckOnlyAfterItsBudgetWithoutProgress(t *testing.T) {
	rig := startHistoryRig(t)
	awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryWaitingForPhone)
	rig.clock.Advance(setupBudgetHistoryStart - time.Second)
	if rig.history(t).Stuck {
		t.Fatal("stuck before the phone's budget passed")
	}
	rig.clock.Advance(2 * time.Second)
	if fact := rig.history(t); !fact.Stuck || fact.Code != HistoryWaitingForPhone {
		t.Fatalf("the phone sent nothing for the whole budget: %+v", fact)
	}
	rig.move(SourceHistory{Queued: 1})
	awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryReceiving)
	if rig.history(t).Stuck {
		t.Fatal("stuck right after the history started to arrive")
	}
	// A slow import whose counts move every few seconds short of the budget is never stuck.
	step := setupBudgetHistory - 10*time.Second
	for range 3 {
		rig.clock.Advance(step)
		if fact := rig.history(t); fact.Stuck {
			var progressed int64
			_ = rig.db.QueryRow(`SELECT progressed_at FROM sync_setup_fact WHERE fact = 'history_received'`).Scan(&progressed)
			t.Fatalf("stuck while chats were still arriving: %+v now %v progressed %v", fact, rig.clock.Now(), time.UnixMilli(progressed))
		}
		rig.saveChats(t, 1)
		rig.move(SourceHistory{Queued: 1})
		want := int64(rig.saved)
		awaitStatus(t, rig.hints, func() bool { return countOf(rig.history(t), "chats") == want })
	}
	rig.clock.Advance(setupBudgetHistory + time.Minute)
	if fact := rig.history(t); !fact.Stuck {
		t.Fatalf("no count moved for longer than the budget: %+v", fact)
	}
}

// A chunk WhatsApp no longer had when it was asked for is given up and the
// phone asked to send it again. When nothing else has come the history says so
// (its own reason code, stuck after the short budget); once other chunks land
// the import goes on as usual, and the furthest progress WhatsApp reported
// rides along in the counts.
func TestHistoryNamesALostChunkAndGoesOnWhenOthersArrive(t *testing.T) {
	rig := startHistoryRig(t)
	awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryWaitingForPhone)
	rig.move(SourceHistory{Unavailable: 1})
	fact := awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryChunkUnavailable)
	if fact.Budget != setupBudgetHistory || fact.Stuck || countOf(fact, "unavailable") != 1 {
		t.Fatalf("history with a lost chunk = %+v", fact)
	}
	rig.clock.Advance(setupBudgetHistory + time.Second)
	if fact := rig.history(t); !fact.Stuck || fact.Code != HistoryChunkUnavailable {
		t.Fatalf("nothing came for the whole budget after the lost chunk: %+v", fact)
	}
	rig.move(SourceHistory{Received: 10, Unbridged: 10, Progress: 40, Unavailable: 1})
	awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryReceiving)
	rig.awaitCount(t, "progress", 40)
	if fact := rig.history(t); fact.Stuck || countOf(fact, "conversations") != 10 {
		t.Fatalf("history once other chunks arrived = %+v", fact)
	}
}

// Local writes arrive by the thousand during an import: the checklist runs at
// most one pass a second for them, and the last write still gets its pass.
func TestLocalWritesTriggerAtMostOnePassASecondAndTheLastOneTrails(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(-time.Minute))
	api := newFakeAPI(t, clock)
	cfg := testConfig(db, api, clock)
	passes := countPasses(&cfg)
	service, _ := startTestService(t, cfg, store)
	waitUntil(t, func() bool { return passes() >= 1 })
	time.Sleep(100 * time.Millisecond)
	first := passes()
	for range 1000 {
		service.Notify(testChat.Key())
	}
	time.Sleep(50 * time.Millisecond)
	if got := passes(); got != first {
		t.Fatalf("%d passes within the same second, want %d", got, first)
	}
	// The gap ends: one trailing pass answers all of them.
	advanceUntil(t, clock, setupNotifyGap, func() bool { return passes() > first })
	time.Sleep(50 * time.Millisecond)
	if got := passes(); got != first+1 {
		t.Fatalf("%d passes after the gap, want one trailing pass after %d", got, first)
	}
}

// The app reports the facts it owns. A report is kept with its since while it
// does not change, bounded by its budget, and survives a service that is not
// running.
func TestTheAppReportsItsFactsAndTheyOutliveTheService(t *testing.T) {
	db, store := openTestStore(t)
	clock := newFakeClock(time.Now().Add(-time.Minute))
	api := newFakeAPI(t, clock)
	cfg := testConfig(db, api, clock)
	var mu stdsync.Mutex
	var heard []FactID
	cfg.OnSetup = func(facts []FactID) {
		mu.Lock()
		heard = append(heard, facts...)
		mu.Unlock()
	}
	passes := countPasses(&cfg)
	service, hints := startTestService(t, cfg, store)
	awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
	before := passes()
	report := Report{Fact: FactPushRegistered, State: StateFailing, Code: "relay_unreachable"}
	if err := service.ReportFact(context.Background(), report); err != nil {
		t.Fatal(err)
	}
	fact := awaitFact(t, hints, db, clock, FactPushRegistered, StateFailing, "relay_unreachable")
	waitUntil(t, func() bool { return passes() > before })
	mu.Lock()
	reported := append([]FactID(nil), heard...)
	mu.Unlock()
	if !slices.Contains(reported, FactPushRegistered) {
		t.Fatalf("the app was told of %v", reported)
	}
	// The same report again changes nothing.
	clock.Advance(time.Minute)
	if err := service.ReportFact(context.Background(), report); err != nil {
		t.Fatal(err)
	}
	if again := readFacts(t, db, clock)[FactPushRegistered]; !again.Since.Equal(fact.Since) || again.Budget != setupBudgetPush {
		t.Fatalf("a repeated report moved the fact: %+v then %+v", fact, again)
	}
	clock.Advance(setupBudgetPush)
	if stuck := readFacts(t, db, clock)[FactPushRegistered]; !stuck.Stuck {
		t.Fatalf("push failing past its budget = %+v", stuck)
	}
	if err := service.ReportFact(context.Background(), Report{Fact: FactSignedIn, State: StateDone}); err == nil {
		t.Fatal("the app reported a fact the service owns")
	}
	// Reported with no service running, and read after the next start.
	service.Stop()
	store.SetChangeNotifier(nil)
	changed, err := ReportFact(context.Background(), db, clock.Now(), Report{Fact: FactSpaceActive, State: StateWorking,
		Code: "provisioning", Counts: []Count{{Name: "chats", Value: 3}}})
	if err != nil || !changed {
		t.Fatalf("report without a service = %v, %v", changed, err)
	}
	facts, err := ReadSetup(context.Background(), db, clock.Now(), false, clock.Now().Add(-time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	for _, fact := range facts {
		switch fact.ID {
		case FactSyncRunning:
			if fact.Code != codeNotStarted || fact.State != StateWorking || fact.Budget != setupBudgetService || !fact.Stuck {
				t.Fatalf("sync running without a service = %+v", fact)
			}
		case FactSpaceActive:
			if fact.Code != "provisioning" || countOf(fact, "chats") != 3 {
				t.Fatalf("Space active = %+v", fact)
			}
		}
	}
	_, hints = startTestService(t, testConfig(db, api, clock), store)
	awaitFact(t, hints, db, clock, FactSyncRunning, StateDone, "")
	if got := readFacts(t, db, clock)[FactSpaceActive]; got.Code != "provisioning" || got.State != StateWorking {
		t.Fatalf("the report did not survive the restart: %+v", got)
	}
}

// The runtime is stopped while a fact is being worked, at each of the facts
// that call the API. The next start finishes the checklist from what the
// database says, and a chat page already registered is not sent again.
func TestAStopAtEachFactIsFinishedByTheNextStart(t *testing.T) {
	for name, fault := range map[string]func(*fakeAPI){
		"device":          func(api *fakeAPI) { api.device.failures = 1000 },
		"chats":           func(api *fakeAPI) { api.chatFault = func(n int) bool { return n >= 2 } },
		"every chat page": func(api *fakeAPI) { api.chatFault = func(int) bool { return true } },
	} {
		t.Run(name, func(t *testing.T) {
			db, store := openTestStore(t)
			sent := time.Now().Add(-time.Hour)
			for index := range 150 {
				saveChat(t, store, fmt.Sprintf("kill-%03d", index), "m0", sent)
			}
			clock := newFakeClock(time.Now().Add(-time.Minute))
			api := newFakeAPI(t, clock)
			fault(api)
			service, hints := startTestService(t, testConfig(db, api, clock), store)
			awaitStatus(t, hints, func() bool {
				facts := readFacts(t, db, clock)
				return facts[FactDeviceRegistered].State == StateFailing || facts[FactChatsRegistered].State == StateFailing
			})
			service.Stop()
			store.SetChangeNotifier(nil)
			api.mu.Lock()
			api.device.failures, api.chatFault = 0, nil
			api.mu.Unlock()
			_, hints = startTestService(t, testConfig(db, api, clock), store)
			awaitFact(t, hints, db, clock, FactSyncRunning, StateDone, "")
			awaitFact(t, hints, db, clock, FactDeviceRegistered, StateDone, "")
			awaitFact(t, hints, db, clock, FactChatsRegistered, StateDone, "")
			facts := readFacts(t, db, clock)
			for _, id := range []FactID{FactSignedIn, FactDeviceRegistered, FactChatsRegistered, FactSyncRunning} {
				if facts[id].State != StateDone {
					t.Errorf("%s = %s/%s after the restart", id, facts[id].State, facts[id].Code)
				}
			}
			api.mu.Lock()
			registered := 0
			for _, known := range api.registered {
				if known {
					registered++
				}
			}
			api.mu.Unlock()
			if registered != 150 {
				t.Fatalf("%d chats registered, want 150", registered)
			}
		})
	}
}

// A chat no paid group funds is parked for an hour. A change of the Space,
// reported into the checklist, asks about it again at once: no recheck wait
// and no separate hint.
func TestASpaceChangeReportedIntoTheChecklistEndsTheParkingAtOnce(t *testing.T) {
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
	api.mu.Lock()
	api.notEntitled[testChat.Key()] = false
	api.mu.Unlock()
	if err := service.ReportFact(context.Background(), Report{Fact: FactSpaceActive, State: StateDone}); err != nil {
		t.Fatal(err)
	}
	release := "DELETE " + chatPath(testChat.Key(), "/upload-lock")
	advanceUntil(t, clock, 2*time.Second, func() bool { return itemsIn(t, db, "done") == 1 && api.count(release) == 1 })
	if status, _ := service.Status(context.Background()); status.NotEntitled != 0 {
		t.Fatalf("status = %+v", status)
	}
	// The same report again is no change, and asks nothing more.
	asked := api.count("POST " + chatPath(testChat.Key(), "/upload-lock"))
	if err := service.ReportFact(context.Background(), Report{Fact: FactSpaceActive, State: StateDone}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	if got := api.count("POST " + chatPath(testChat.Key(), "/upload-lock")); got != asked {
		t.Fatalf("a repeated report made %d more lock requests", got-asked)
	}
}

// Chats are made as chunks land, so everything stored can be a chat while the
// history is not all here: the history is not done until WhatsApp's own
// progress says so, and it is once it does.
func TestHistoryIsNotDoneWhileTheSourceSaysMoreIsComing(t *testing.T) {
	rig := startHistoryRig(t)
	awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryWaitingForPhone)
	rig.saveChats(t, 2)
	rig.move(SourceHistory{Received: 2, Unbridged: 0, Progress: 40})
	awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateWorking, HistoryReceiving)
	rig.awaitCount(t, "progress", 40)
	rig.move(SourceHistory{Received: 6, Unbridged: 0, Progress: 100})
	fact := awaitFact(t, rig.hints, rig.db, rig.clock, FactHistoryReceived, StateDone, "")
	if countOf(fact, "progress") != 100 {
		t.Fatalf("history done = %+v", fact)
	}
}
