package sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// Import coverage (M10): the counts of the history runs in the durable
// queue, which read the same with the service running or stopped.

func insertRun(t *testing.T, db *sql.DB, key, state string, run historyPayload) {
	t.Helper()
	encoded, err := json.Marshal(run)
	if err != nil {
		t.Fatal(err)
	}
	chatKey := strings.Repeat("c", 63) + key
	_, err = db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
		VALUES ('history_run', ?, ?, ?, 0, 0, ?)`, chatKey, "history:"+key, state, string(encoded))
	if err != nil {
		t.Fatal(err)
	}
}

func windowsOf(counts ...int64) []descriptor {
	windows := make([]descriptor, len(counts))
	for index, count := range counts {
		windows[index] = descriptor{FromSeq: int64(index)*1000 + 1, ThroughSeq: int64(index)*1000 + count, MessageCount: count}
	}
	return windows
}

func TestCoverageIsZeroWithoutAnyHistoryRun(t *testing.T) {
	db, _ := openTestStore(t)
	coverage, err := ReadCoverage(context.Background(), db)
	if err != nil || coverage != (Coverage{}) {
		t.Fatalf("coverage = %+v, %v", coverage, err)
	}
}

func TestCoverageSumsTheRunsAndCountsTheWindowsOfARunThatGaveUpAsFailed(t *testing.T) {
	db, _ := openTestStore(t)
	// A run still going: its first job (100 messages) finished, the rest is to do.
	insertRun(t, db, "1", "queued", historyPayload{
		Windows: windowsOf(100, 100, 50), Discovered: 250, Fetched: 250, Processed: 100, Done: []string{"job-1"}})
	// A finished run with 30 messages another device held, one window failed, one unavailable.
	insertRun(t, db, "2", "done", historyPayload{
		Windows: windowsOf(40, 20, 10), Discovered: 100, Fetched: 100, Committed: 30,
		Processed: 40, Failed: 20, Unavailable: 10, Done: []string{"job-2", "job-3"}})
	// A run that ran out of attempts after its first 100 messages: the other 150 are failed.
	insertRun(t, db, "3", "failed", historyPayload{
		Windows: windowsOf(100, 100, 50), Discovered: 250, Fetched: 250, Processed: 100, Done: []string{"job-4"}})
	// Edits, deletes and Remember this requests plan no messages of their own.
	for _, kind := range []string{"edit", "delete", "remember"} {
		if _, err := db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
			VALUES (?, ?, ?, 'done', 0, 0, '{"descriptor":{"messageCount":9},"discovered":9}')`, kind, strings.Repeat("d", 64), kind+":x"); err != nil {
			t.Fatal(err)
		}
	}
	coverage, err := ReadCoverage(context.Background(), db)
	want := Coverage{Discovered: 600, Fetched: 600, Processed: 100 + 30 + 40 + 100, Failed: 20 + 150, Unavailable: 10}
	if err != nil || coverage != want {
		t.Fatalf("coverage = %+v, %v; want %+v", coverage, err, want)
	}
}

func TestAJobCountsItsMessagesByHowItEnded(t *testing.T) {
	run := historyPayload{Windows: windowsOf(100, 100, 50, 25)}
	run.settle(historyJob{FromWindow: 0, ThroughWindow: 1}, false, 0)
	run.settle(historyJob{FromWindow: 2, ThroughWindow: 2}, true, 20)
	// A job that names windows past the plan counts only the planned ones, and
	// more unavailable messages than it has are clamped.
	run.settle(historyJob{FromWindow: 3, ThroughWindow: 9}, false, 1_000)
	if run.Processed != 200 || run.Failed != 30 || run.Unavailable != 45 {
		t.Fatalf("processed %d, failed %d, unavailable %d", run.Processed, run.Failed, run.Unavailable)
	}
}

func TestAHistoryRunEveryMessageOfWhichAnotherDeviceUploadedCountsProcessed(t *testing.T) {
	db, store := openTestStore(t)
	start := time.Date(2026, 10, 1, 9, 0, 0, 0, time.UTC)
	for index := range 120 {
		if _, err := store.SaveInbound(context.Background(), localmatrix.InboundMessage{Network: testChat.Network,
			AccountID: testChat.AccountID, PortalID: testChat.PortalID, ReceiverID: testChat.AccountID,
			MessageID: fmt.Sprintf("a%d", index), RevisionID: "0", SenderID: "peer",
			SourceTime: start.Add(time.Duration(index) * time.Second), Text: fmt.Sprintf("old %d", index)}); err != nil {
			t.Fatal(err)
		}
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	for index := range 120 {
		api.held[sourceKey{MessageID: fmt.Sprintf("a%d", index), Revision: originalRevision}] = true
	}
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && itemsIn(t, db, "queued") == 0 })
	// The run ended before any window was streamed, and says all 120 are processed.
	coverage, err := ReadCoverage(context.Background(), db)
	if err != nil || coverage != (Coverage{Discovered: 120, Fetched: 120, Processed: 120}) {
		t.Fatalf("coverage = %+v, %v", coverage, err)
	}
}

// Per-chat coverage (FT-10): the same counts under each chat's key, a page at
// a time, so a Space adds up its own chats' share.

func chatKeyOf(index int) string { return fmt.Sprintf("%064x", index) }

func insertChatRun(t *testing.T, db *sql.DB, chatKey, idempotency, state string, run historyPayload) {
	t.Helper()
	encoded, err := json.Marshal(run)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
		VALUES ('history_run', ?, ?, ?, 0, 0, ?)`, chatKey, idempotency, state, string(encoded)); err != nil {
		t.Fatal(err)
	}
}

// readAllChats reads every page of limit chats and returns them with the
// number of pages it took.
func readAllChats(t *testing.T, db *sql.DB, limit int) ([]ChatCoverage, int) {
	t.Helper()
	var chats []ChatCoverage
	after, pages := "", 0
	for {
		page, err := ReadChatCoverage(context.Background(), db, after, limit)
		if err != nil {
			t.Fatal(err)
		}
		pages++
		if len(page.Chats) > limit {
			t.Fatalf("page of %d chats over the limit %d", len(page.Chats), limit)
		}
		chats = append(chats, page.Chats...)
		if page.Next == "" {
			return chats, pages
		}
		if page.Next != page.Chats[len(page.Chats)-1].ChatKey || page.Next <= after {
			t.Fatalf("cursor %q after %q does not move on from the page's last chat", page.Next, after)
		}
		after = page.Next
	}
}

func TestChatCoverageIsEmptyWithoutAnyHistoryRun(t *testing.T) {
	db, _ := openTestStore(t)
	page, err := ReadChatCoverage(context.Background(), db, "", 10)
	if err != nil || len(page.Chats) != 0 || page.Next != "" {
		t.Fatalf("page = %+v, %v", page, err)
	}
}

func TestChatCoverageKeepsEachChatsCountsApartAndAddsUpAcrossRuns(t *testing.T) {
	db, _ := openTestStore(t)
	// Chat 1 has two runs: 100 + 40 of its messages read, 20 failed.
	insertChatRun(t, db, chatKeyOf(1), "history:a", "done", historyPayload{
		Windows: windowsOf(100), Discovered: 100, Fetched: 100, Processed: 100, Done: []string{"j1"}})
	insertChatRun(t, db, chatKeyOf(1), "history:b", "done", historyPayload{
		Windows: windowsOf(40, 20), Discovered: 60, Fetched: 60, Processed: 40, Failed: 20, Done: []string{"j2", "j3"}})
	// Chat 2: 30 held by another device, 10 unavailable, the rest still queued.
	insertChatRun(t, db, chatKeyOf(2), "history:c", "queued", historyPayload{
		Windows: windowsOf(50, 50), Discovered: 100, Fetched: 100, Committed: 30, Unavailable: 10, Done: []string{"j4"}})
	// An edit plans no messages of its own, so its chat is not listed.
	if _, err := db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
		VALUES ('edit', ?, 'edit:x', 'done', 0, 0, '{}')`, chatKeyOf(3)); err != nil {
		t.Fatal(err)
	}
	chats, pages := readAllChats(t, db, 10)
	want := []ChatCoverage{
		{ChatKey: chatKeyOf(1), Coverage: Coverage{Discovered: 160, Fetched: 160, Processed: 140, Failed: 20}},
		{ChatKey: chatKeyOf(2), Coverage: Coverage{Discovered: 100, Fetched: 100, Processed: 30, Unavailable: 10}},
	}
	if pages != 1 || len(chats) != len(want) || chats[0] != want[0] || chats[1] != want[1] {
		t.Fatalf("chats = %+v in %d pages; want %+v", chats, pages, want)
	}
}

func TestChatCoverageCountsTheWindowsOfARunThatGaveUpAsFailedInItsOwnChat(t *testing.T) {
	db, _ := openTestStore(t)
	// Chats 1 to 5, a page of two at a time: runs that gave up sit on the last chat of a page (2),
	// in the middle of one (3) and on the last page (5), each after 100 of 250 messages.
	for index := 1; index <= 5; index++ {
		state := "done"
		if index == 2 || index == 3 || index == 5 {
			state = "failed"
		}
		insertChatRun(t, db, chatKeyOf(index), "history:"+chatKeyOf(index), state, historyPayload{
			Windows: windowsOf(100, 100, 50), Discovered: 250, Fetched: 250, Processed: 100, Done: []string{"job"}})
	}
	chats, pages := readAllChats(t, db, 2)
	if pages != 3 || len(chats) != 5 {
		t.Fatalf("%d chats in %d pages", len(chats), pages)
	}
	for index, chat := range chats {
		failed := int64(0)
		if state := index + 1; state == 2 || state == 3 || state == 5 {
			failed = 150
		}
		if chat.ChatKey != chatKeyOf(index+1) || chat.Failed != failed || chat.Processed != 100 {
			t.Fatalf("chat %d = %+v, want failed %d", index+1, chat, failed)
		}
	}
}

func TestChatCoveragePagesEndExactlyAtTheLastChatAndResumeAfterACursor(t *testing.T) {
	db, _ := openTestStore(t)
	for index := 1; index <= 4; index++ {
		insertChatRun(t, db, chatKeyOf(index), "history:"+chatKeyOf(index), "queued", historyPayload{
			Windows: windowsOf(10), Discovered: 10, Fetched: 10})
	}
	ctx := context.Background()
	// Exactly the limit left: no next page, so the reader makes no empty request.
	page, err := ReadChatCoverage(ctx, db, "", 4)
	if err != nil || len(page.Chats) != 4 || page.Next != "" {
		t.Fatalf("exact page = %+v, %v", page, err)
	}
	// One more than the limit: a cursor on the last chat returned, and the next page starts after it.
	page, err = ReadChatCoverage(ctx, db, "", 3)
	if err != nil || len(page.Chats) != 3 || page.Next != chatKeyOf(3) {
		t.Fatalf("first page = %+v, %v", page, err)
	}
	page, err = ReadChatCoverage(ctx, db, page.Next, 3)
	if err != nil || len(page.Chats) != 1 || page.Chats[0].ChatKey != chatKeyOf(4) || page.Next != "" {
		t.Fatalf("second page = %+v, %v", page, err)
	}
	// A cursor past the last chat reads nothing.
	if page, err = ReadChatCoverage(ctx, db, chatKeyOf(4), 3); err != nil || len(page.Chats) != 0 || page.Next != "" {
		t.Fatalf("page past the end = %+v, %v", page, err)
	}
}

func TestChatCoverageRefusesAPageOutsideTheLimit(t *testing.T) {
	db, _ := openTestStore(t)
	for _, limit := range []int{-1, 0, coverageChatsMax + 1} {
		if _, err := ReadChatCoverage(context.Background(), db, "", limit); err == nil {
			t.Fatalf("a page of %d chats was read", limit)
		}
	}
	if _, err := ReadChatCoverage(context.Background(), db, "", coverageChatsMax); err != nil {
		t.Fatalf("a full page was refused: %v", err)
	}
}

func TestChatCoverageOfAThousandChatsPagesAndAddsUpToTheConnectionsTotal(t *testing.T) {
	db, _ := openTestStore(t)
	txn, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for index := range 1_000 {
		state, run := "done", historyPayload{Windows: windowsOf(200, 100), Discovered: 300, Fetched: 300, Processed: 300,
			Done: []string{"job"}}
		switch index % 5 {
		case 1:
			state, run = "failed", historyPayload{Windows: windowsOf(200, 100), Discovered: 300, Fetched: 300, Processed: 200,
				Done: []string{"job"}}
		case 2:
			state, run = "queued", historyPayload{Windows: windowsOf(200, 100), Discovered: 300, Fetched: 300, Committed: 50,
				Unavailable: 25}
		}
		encoded, err := json.Marshal(run)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := txn.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
			VALUES ('history_run', ?, ?, ?, 0, 0, ?)`, chatKeyOf(index), "history:"+chatKeyOf(index), state, string(encoded)); err != nil {
			t.Fatal(err)
		}
	}
	if err := txn.Commit(); err != nil {
		t.Fatal(err)
	}
	chats, pages := readAllChats(t, db, coverageChatsMax)
	var sum Coverage
	for index, chat := range chats {
		if chat.ChatKey != chatKeyOf(index) {
			t.Fatalf("chat %d is %q", index, chat.ChatKey)
		}
		sum.Discovered += chat.Discovered
		sum.Fetched += chat.Fetched
		sum.Processed += chat.Processed
		sum.Failed += chat.Failed
		sum.Unavailable += chat.Unavailable
	}
	total, err := ReadCoverage(context.Background(), db)
	if err != nil || pages != 10 || len(chats) != 1_000 || sum != total {
		t.Fatalf("%d chats in %d pages sum to %+v; the connection's total is %+v, %v", len(chats), pages, sum, total, err)
	}
	if total.Failed != 200*100 {
		t.Fatalf("failed = %d, want the 100 unsettled messages of each of the 200 runs that gave up", total.Failed)
	}
}

// A chat with few pending messages is planned as a live window, not a history
// run (planChat), so its messages count by the window's item.

func insertWindowItem(t *testing.T, db *sql.DB, chatKey, key, state string, messages int64) {
	t.Helper()
	encoded, err := json.Marshal(windowPayload{
		Descriptor: descriptor{FromSeq: 1, ThroughSeq: messages, MessageCount: messages}, Identity: key})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO sync_queue (kind, chat_key, idempotency_key, state, attempts, next_attempt_at, payload)
		VALUES ('window', ?, ?, ?, 0, 0, ?)`, chatKey, "window:"+key, state, string(encoded)); err != nil {
		t.Fatal(err)
	}
}

func TestCoverageCountsTheMessagesOfLiveWindowsByHowTheirItemsEnded(t *testing.T) {
	db, _ := openTestStore(t)
	// Chat 1 is small: a live window streamed (40 messages), one still queued (10) and one that gave up (5).
	insertWindowItem(t, db, chatKeyOf(1), "a", "done", 40)
	insertWindowItem(t, db, chatKeyOf(1), "b", "queued", 10)
	insertWindowItem(t, db, chatKeyOf(1), "c", "failed", 5)
	// Chat 2 has a history run of 100 messages, all read, and a live window of the messages that came after it.
	insertChatRun(t, db, chatKeyOf(2), "history:d", "done", historyPayload{
		Windows: windowsOf(100), Discovered: 100, Fetched: 100, Processed: 100, Done: []string{"j1"}})
	insertWindowItem(t, db, chatKeyOf(2), "e", "queued", 3)
	total, err := ReadCoverage(context.Background(), db)
	want := Coverage{Discovered: 158, Fetched: 158, Processed: 140, Failed: 5}
	if err != nil || total != want {
		t.Fatalf("coverage = %+v, %v; want %+v", total, err, want)
	}
	chats, _ := readAllChats(t, db, 10)
	if len(chats) != 2 ||
		chats[0] != (ChatCoverage{ChatKey: chatKeyOf(1), Coverage: Coverage{Discovered: 55, Fetched: 55, Processed: 40, Failed: 5}}) ||
		chats[1] != (ChatCoverage{ChatKey: chatKeyOf(2), Coverage: Coverage{Discovered: 103, Fetched: 103, Processed: 100}}) {
		t.Fatalf("chats = %+v", chats)
	}
}

func TestACommittedSmallChatCountsAsFoundAndReadThroughTheService(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-48 * time.Hour).UTC()
	// 60 messages, under a live window's 100: the planner makes no history run of them.
	for index := range 60 {
		saveMessage(t, store, fmt.Sprintf("s%d", index), sent.Add(time.Duration(index)*time.Second), fmt.Sprintf("small %d", index))
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && itemsIn(t, db, "queued") == 0 })
	status, err := service.Status(context.Background())
	if err != nil || status.HistoryRuns != 0 || status.Synced != 1 {
		t.Fatalf("status = %+v, %v", status, err)
	}
	total, err := ReadCoverage(context.Background(), db)
	want := Coverage{Discovered: 60, Fetched: 60, Processed: 60}
	if err != nil || total != want {
		t.Fatalf("coverage = %+v, %v; want %+v", total, err, want)
	}
	page, err := ReadChatCoverage(context.Background(), db, "", 10)
	if err != nil || len(page.Chats) != 1 || page.Chats[0] != (ChatCoverage{ChatKey: testChat.Key(), Coverage: want}) {
		t.Fatalf("chats = %+v, %v", page, err)
	}
}
