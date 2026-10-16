package sync

import (
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func chatRow(sequence int64, kind localmatrix.ChatRowKind, messageID, revision string) localmatrix.ChatRow {
	return localmatrix.ChatRow{Sequence: sequence, Kind: kind, MessageID: messageID, RevisionID: revision}
}

func TestEachMessageOfAWindowIsAskedAboutAtItsRevisionThere(t *testing.T) {
	rows := []localmatrix.ChatRow{
		chatRow(1, localmatrix.ChatRowMessage, "m1", "0"),
		chatRow(2, localmatrix.ChatRowMessage, "m2", "0"),
		chatRow(3, localmatrix.ChatRowEdit, "m1", "rev-1"),
		// An edit of a message planned in another window names nothing here.
		chatRow(4, localmatrix.ChatRowEdit, "elsewhere", "rev-9"),
		chatRow(5, localmatrix.ChatRowEdit, "m1", "rev-2"),
	}
	want := []sourceKey{{MessageID: "m1", Revision: "rev-2"}, {MessageID: "m2", Revision: originalRevision}}
	if got := currentSources(rows); !slices.Equal(got, want) {
		t.Fatalf("current sources = %v", got)
	}
	// A held message goes with its edits; an older revision held leaves it in.
	kept, dropped := withoutKnown(rows, map[sourceKey]bool{{MessageID: "m1", Revision: "rev-2"}: true})
	if dropped != 1 || len(kept) != 2 || kept[0].MessageID != "m2" || kept[1].MessageID != "elsewhere" {
		t.Fatalf("kept %v, dropped %d", kept, dropped)
	}
	if kept, dropped := withoutKnown(rows, map[sourceKey]bool{{MessageID: "m1", Revision: originalRevision}: true}); dropped != 0 ||
		len(kept) != len(rows) {
		t.Fatalf("an older held revision dropped %d rows", dropped)
	}
	if hasMessage(kept[1:]) || !hasMessage(kept) {
		t.Fatal("an edit of a message elsewhere counted as a message")
	}
	long := sourceKey{MessageID: string(make([]rune, maxSourceIDLength+1)), Revision: originalRevision}
	if askable(long) || askable(sourceKey{MessageID: "m1"}) || !askable(want[0]) {
		t.Fatal("ids the API refuses were asked about")
	}
}

func knownRows(t *testing.T, service *Service) int {
	t.Helper()
	var count int
	if err := service.cfg.Writer.QueryRow(`SELECT count(*) FROM sync_known_source`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func TestALiveWindowLeavesOutTheMessagesAnotherDeviceUploaded(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour).UTC()
	for index := range 3 {
		saveMessage(t, store, fmt.Sprintf("m%d", index), sent.Add(time.Duration(index)*time.Second), fmt.Sprintf("text %d", index))
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.held[sourceKey{MessageID: "m0", Revision: originalRevision}] = true
	api.held[sourceKey{MessageID: "m2", Revision: originalRevision}] = true
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	release := "DELETE " + chatPath(testChat.Key(), "/upload-lock")
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && api.count(release) == 1 })
	windows := api.received()
	if len(windows) != 1 || len(windows[0]) != 1 || windows[0][0]["text"] != "text 1" {
		t.Fatalf("streamed windows = %v", windows)
	}
	api.mu.Lock()
	job, asked := api.jobs["job-1"], api.asked
	api.mu.Unlock()
	if asked != 3 || job.windows[0].MessageCount != 1 || job.windows[0].FromSeq != 1 || job.windows[0].ThroughSeq != 3 {
		t.Fatalf("asked about %d messages; enqueued %+v", asked, job.windows)
	}
	if knownRows(t, service) != 2 {
		t.Fatalf("known sources = %d", knownRows(t, service))
	}
}

func TestALiveWindowAnotherDeviceUploadedWholeIsNotEnqueued(t *testing.T) {
	db, store := openTestStore(t)
	sent := time.Now().Add(-time.Hour).UTC()
	saveMessage(t, store, "m0", sent, "before")
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	api.held[sourceKey{MessageID: "m0", Revision: "rev-2"}] = true
	insertEdit(t, db, "m0", "rev-2", "after", sent.Add(time.Second))
	_, hints := startTestService(t, testConfig(db, api, clock), store)
	release := "DELETE " + chatPath(testChat.Key(), "/upload-lock")
	awaitStatus(t, hints, func() bool { return itemsIn(t, db, "done") == 1 && api.count(release) == 1 })
	if windows := api.count("POST " + chatPath(testChat.Key(), "/windows")); windows != 0 {
		t.Fatalf("enqueued %d windows of messages already uploaded", windows)
	}
}

func TestAHistoryRunLeavesOutUploadedMessagesAndCountsThemProcessed(t *testing.T) {
	db, store := openTestStore(t)
	start := time.Date(2026, 10, 1, 9, 0, 0, 0, time.UTC)
	for index := range 250 {
		if _, err := store.SaveInbound(context.Background(), localmatrix.InboundMessage{Network: testChat.Network,
			AccountID: testChat.AccountID, PortalID: testChat.PortalID, ReceiverID: testChat.AccountID,
			MessageID: fmt.Sprintf("h%d", index), RevisionID: "0", SenderID: "peer",
			SourceTime: start.Add(time.Duration(index/100) * 24 * time.Hour).Add(time.Duration(index) * time.Second),
			Text:       fmt.Sprintf("history %d", index)}); err != nil {
			t.Fatal(err)
		}
	}
	clock := newFakeClock(time.Now().Add(time.Hour))
	api := newFakeAPI(t, clock)
	// Another device uploaded the first day and a half: window 0 whole, window 1 in part.
	for index := range 150 {
		api.held[sourceKey{MessageID: fmt.Sprintf("h%d", index), Revision: originalRevision}] = true
	}
	service, hints := startTestService(t, testConfig(db, api, clock), store)
	awaitStatus(t, hints, func() bool {
		api.mu.Lock()
		defer api.mu.Unlock()
		return api.jobs["job-1"] != nil && api.jobs["job-1"].finished && itemsIn(t, db, "queued") == 0
	})
	api.mu.Lock()
	defer api.mu.Unlock()
	run := api.jobs["job-1"]
	// Window 1 is rebuilt without the uploaded half; its worker gets the same digest from the record.
	if len(api.histories) != 1 || run.kind != "history" || len(run.windows) != 2 || run.unavailable != 0 ||
		len(run.received) != 2 || len(run.received[0]) != 50 || len(run.received[1]) != 50 ||
		run.received[0][0]["text"] != "history 150" || run.windows[0].FromSeq != 101 {
		t.Fatalf("history run: windows %+v, %d unavailable, %d received", run.windows, run.unavailable, len(run.received))
	}
	body := api.histories[0]
	if body["discovered"] != float64(250) || body["fetched"] != float64(250) || body["committed"] != float64(150) {
		t.Fatalf("history run counts = %v %v %v", body["discovered"], body["fetched"], body["committed"])
	}
	if api.asked != 250 || knownRows(t, service) != 150 {
		t.Fatalf("asked about %d messages, recorded %d", api.asked, knownRows(t, service))
	}
	// The 150 left out and the 100 streamed all count processed (M10).
	coverage, err := ReadCoverage(context.Background(), db)
	if err != nil || coverage != (Coverage{Discovered: 250, Fetched: 250, Processed: 250}) {
		t.Fatalf("coverage = %+v, %v", coverage, err)
	}
}
