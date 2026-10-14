package sync

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func at(value string) time.Time {
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		panic(err)
	}
	return parsed
}

func pointer[T any](value T) *T { return &value }

// The digest the TS worker computes (platform/digest over WINDOW_DIGEST_DOMAIN)
// for these three events, generated with bun from the same values.
func TestWindowDigestMatchesTheWorkerGoldenVector(t *testing.T) {
	chat := localmatrix.ChatScope{Network: "whatsapp", AccountID: "acct<1>", PortalID: "conv& "}
	rows := []localmatrix.ChatRow{
		{Sequence: 7, Kind: localmatrix.ChatRowMessage, EventID: "$e1:telephone.computer.local", MessageID: "m1",
			SenderID: "acct<1>", SourceTime: at("2026-10-12T01:02:03Z"), OriginalMessageAt: pointer(at("2026-10-12T01:02:03Z")),
			ObservedAt: pointer(at("2026-10-12T01:02:03.5Z")), Text: "héllo \"q\" \\ \n\t\u0001 <b>&amp; 你好 😀",
			ReplyToID: "m0", ReplyToPartID: pointer("p"), MediaHandle: "abc"},
		{Sequence: 9, Kind: localmatrix.ChatRowEdit, EventID: "$e2", MessageID: "m1", RevisionID: "messenger_ls_edit:2",
			SenderID: "acct<1>", SourceTime: at("2026-10-12T02:00:00Z"), Text: "edited"},
		{Sequence: 12, Kind: localmatrix.ChatRowRemoval, EventID: "$e3", MessageID: "m2",
			ObservedAt: pointer(at("2026-10-12T05:00:00Z"))},
	}
	w := buildWindow(chat, 7, 12, rows)
	if w.Digest != "80c0afd8eaa052de9ed5d2ece2a40839afedf1007a27d81e74825082d4581241" {
		t.Fatalf("window digest = %s", w.Digest)
	}
	if chat.Key() != "2a5ffa3c3498b6435a9a2b1370d56d52a1c76ff081fbb94addcd4a8203374ac4" {
		t.Fatalf("chat key = %s", chat.Key())
	}
	again := buildWindow(chat, 7, 12, rows)
	if again.Identity != w.Identity {
		t.Fatal("the same membership has two identities")
	}
	rows[0].Text = "other text"
	if changed := buildWindow(chat, 7, 12, rows); changed.Identity != w.Identity || changed.Digest == w.Digest {
		t.Fatal("identity follows membership only; the digest follows content")
	}
	if fewer := buildWindow(chat, 7, 12, rows[:2]); fewer.Identity == w.Identity {
		t.Fatal("a removed member must change the identity")
	}
}

var testChat = localmatrix.ChatScope{Network: "whatsapp", AccountID: "account-a", PortalID: "chat-a"}

func messageRow(sequence int64, sent time.Time, text string) localmatrix.ChatRow {
	return localmatrix.ChatRow{Sequence: sequence, Kind: localmatrix.ChatRowMessage, EventID: fmt.Sprintf("$event-%d", sequence),
		MessageID: fmt.Sprintf("message-%d", sequence), SenderID: "peer", SourceTime: sent, Text: text,
		ObservedAt: pointer(sent)}
}

func ranges(windows []window) [][3]int64 {
	out := make([][3]int64, len(windows))
	for index, w := range windows {
		out[index] = [3]int64{w.FromSeq, w.ThroughSeq, int64(len(w.Rows))}
	}
	return out
}

func TestHistoryWindowsSplitByLocalDayInTheDeviceTimezone(t *testing.T) {
	kualaLumpur, err := time.LoadLocation("Asia/Kuala_Lumpur")
	if err != nil {
		t.Fatal(err)
	}
	// 15:30 UTC is 23:30 in Kuala Lumpur: the second message falls on the next
	// local day there (two hours later, past the overlap gap) and the third on
	// that same day, while in UTC the first two share a day.
	rows := []localmatrix.ChatRow{
		messageRow(1, at("2026-10-11T15:30:00Z"), "a"),
		messageRow(2, at("2026-10-11T17:30:00Z"), "b"),
		messageRow(4, at("2026-10-12T15:30:00Z"), "c"),
	}
	plan := func(location *time.Location) plan {
		planner := newHistoryPlanner(testChat, location, 0, 64)
		for _, row := range rows {
			if !planner.add(row) {
				t.Fatal("run bound reached")
			}
		}
		return planner.finish()
	}
	inKL := plan(kualaLumpur)
	if got := ranges(inKL.Windows); fmt.Sprint(got) != "[[1 1 1] [2 4 2]]" || inKL.Through != 4 {
		t.Fatalf("Kuala Lumpur days = %v through %d", got, inKL.Through)
	}
	inUTC := plan(time.UTC)
	if got := ranges(inUTC.Windows); fmt.Sprint(got) != "[[1 2 2] [3 4 1]]" {
		t.Fatalf("UTC days = %v", got)
	}
}

func TestHistoryWindowsKeepAConversationAcrossMidnightWithinBounds(t *testing.T) {
	var rows []localmatrix.ChatRow
	start := at("2026-10-11T23:50:00Z")
	// 30 messages a minute apart from 23:50: 20 may run past midnight, then the day splits.
	for index := range 30 {
		rows = append(rows, messageRow(int64(index+1), start.Add(time.Duration(index)*time.Minute), "x"))
	}
	// A message 40 minutes later on the same new day starts nothing new.
	rows = append(rows, messageRow(31, start.Add(70*time.Minute), "late"))
	planner := newHistoryPlanner(testChat, time.UTC, 0, 64)
	for _, row := range rows {
		planner.add(row)
	}
	result := planner.finish()
	if got := ranges(result.Windows); fmt.Sprint(got) != "[[1 30 30] [31 31 1]]" {
		t.Fatalf("overlap windows = %v", got)
	}
	// With a gap longer than the overlap gap, midnight splits at once.
	gapped := newHistoryPlanner(testChat, time.UTC, 0, 64)
	gapped.add(messageRow(1, at("2026-10-11T23:00:00Z"), "x"))
	gapped.add(messageRow(2, at("2026-10-12T00:10:00Z"), "y"))
	if got := ranges(gapped.finish().Windows); fmt.Sprint(got) != "[[1 1 1] [2 2 1]]" {
		t.Fatalf("gapped windows = %v", got)
	}
	// Past the overlap bound the window closes and the next day continues.
	long := newHistoryPlanner(testChat, time.UTC, 0, 64)
	for index := range 40 {
		long.add(messageRow(int64(index+1), at("2026-10-11T23:59:00Z").Add(time.Duration(index)*time.Minute), "z"))
	}
	if got := ranges(long.finish().Windows); fmt.Sprint(got) != "[[1 21 21] [22 40 19]]" {
		t.Fatalf("bounded overlap windows = %v", got)
	}
}

func TestHistoryWindowsSplitByTokenEstimateAndMessageCount(t *testing.T) {
	day := at("2026-10-12T01:00:00Z")
	big := make([]byte, 40_000)
	for index := range big {
		big[index] = 'a'
	}
	planner := newHistoryPlanner(testChat, time.UTC, 0, 64)
	for index := range 6 {
		planner.add(messageRow(int64(index+1), day.Add(time.Duration(index)*time.Second), string(big)))
	}
	// 10,016 tokens each: two fit in 24,000.
	if got := ranges(planner.finish().Windows); fmt.Sprint(got) != "[[1 2 2] [3 4 2] [5 6 2]]" {
		t.Fatalf("token windows = %v", got)
	}
	counted := newHistoryPlanner(testChat, time.UTC, 0, 64)
	for index := range historyWindowMessages + 1 {
		counted.add(messageRow(int64(index+1), day.Add(time.Duration(index)*time.Second), "hi"))
	}
	if got := ranges(counted.finish().Windows); fmt.Sprint(got) != "[[1 500 500] [501 501 1]]" {
		t.Fatalf("count windows = %v", got)
	}
}

func TestHistoryRunStopsAtItsWindowBoundAndLeavesTheRestUnplanned(t *testing.T) {
	planner := newHistoryPlanner(testChat, time.UTC, 10, 2)
	accepted := 0
	for index := range 3 {
		if !planner.add(messageRow(int64(11+index), at("2026-10-10T00:00:00Z").AddDate(0, 0, index), "x")) {
			break
		}
		accepted++
	}
	result := planner.finish()
	if accepted != 2 || fmt.Sprint(ranges(result.Windows)) != "[[11 11 1] [12 12 1]]" || result.Through != 12 {
		t.Fatalf("bounded run accepted %d: %v through %d", accepted, ranges(result.Windows), result.Through)
	}
}

func TestPlannedWindowsNeverShareAnObservationAndSkipRemovedMessages(t *testing.T) {
	day := at("2026-10-12T01:00:00Z")
	removed := messageRow(2, day, "")
	removed.Removed = true
	removal := localmatrix.ChatRow{Sequence: 5, Kind: localmatrix.ChatRowRemoval, EventID: "$removal", MessageID: "message-2"}
	editRow := localmatrix.ChatRow{Sequence: 6, Kind: localmatrix.ChatRowEdit, EventID: "$edit", MessageID: "message-1",
		RevisionID: "rev-2", SenderID: "peer", SourceTime: day.Add(time.Hour), Text: "edited"}
	rows := []localmatrix.ChatRow{messageRow(1, day, "a"), removed, messageRow(3, day, "c"), removal, editRow}
	planner := newHistoryPlanner(testChat, time.UTC, 0, 64)
	for _, row := range rows {
		planner.add(row)
	}
	result := planner.finish()
	if got := ranges(result.Windows); fmt.Sprint(got) != "[[1 6 3]]" || result.Through != 6 {
		t.Fatalf("windows = %v through %d", got, result.Through)
	}
	if len(result.Removals) != 1 || result.Removals[0].Sequence != 5 || len(result.Edits) != 1 || result.Edits[0].WindowFrom != 1 {
		t.Fatalf("removals %+v edits %+v", result.Removals, result.Edits)
	}
	// A live window planned after it starts after its through sequence.
	next := planLive(testChat, result.Through, []localmatrix.ChatRow{messageRow(7, day, "d")}, day.Add(time.Hour))
	if !next.Ready || fmt.Sprint(ranges(next.Plan.Windows)) != "[[7 7 1]]" {
		t.Fatalf("live after history = %+v", next)
	}
}

func TestLiveWindowFlushesOnQuietOrMaxMessages(t *testing.T) {
	now := at("2026-10-12T10:00:00Z")
	recent := []localmatrix.ChatRow{messageRow(1, now.Add(-time.Second), "a"), messageRow(2, now.Add(-500*time.Millisecond), "b")}
	waiting := planLive(testChat, 0, recent, now)
	if waiting.Ready || !waiting.Due.Equal(now.Add(-500*time.Millisecond).Add(LiveWindowQuietMS*time.Millisecond)) {
		t.Fatalf("a chat still talking waits for quiet: %+v", waiting)
	}
	quiet := planLive(testChat, 0, recent, waiting.Due)
	if !quiet.Ready || fmt.Sprint(ranges(quiet.Plan.Windows)) != "[[1 2 2]]" || quiet.Plan.Through != 2 {
		t.Fatalf("quiet flush = %+v", quiet)
	}
	var busy []localmatrix.ChatRow
	for index := range LiveWindowMaxMessages + 5 {
		busy = append(busy, messageRow(int64(index+1), now, "x"))
	}
	full := planLive(testChat, 0, busy, now)
	if !full.Ready || fmt.Sprint(ranges(full.Plan.Windows)) != "[[1 100 100]]" || full.Plan.Through != 100 {
		t.Fatalf("max flush = %v through %d", ranges(full.Plan.Windows), full.Plan.Through)
	}
}

func TestFramesStayWithinTheEventAndByteBounds(t *testing.T) {
	var rows []localmatrix.ChatRow
	for index := range 250 {
		rows = append(rows, messageRow(int64(index+1), at("2026-10-12T10:00:00Z"), strings.Repeat("a", 9000)))
	}
	w := buildWindow(testChat, 1, 250, rows)
	split := frames(w, 100, 300_000)
	total := 0
	for _, frame := range split {
		if len(frame) > 300_000 {
			t.Fatalf("frame of %d bytes", len(frame))
		}
		total++
	}
	// About 9.3 KB an event: 32 events a frame, so 8 frames.
	if total != 8 {
		t.Fatalf("frames = %d", total)
	}
	if count := len(frames(buildWindow(testChat, 1, 250, rows), 100, 1<<20)); count != 3 {
		t.Fatalf("event-bound frames = %d", count)
	}
}
