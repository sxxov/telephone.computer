package notify

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/readmodel"
)

// manualClock hands out timers the test fires; created reports each one.
type manualClock struct {
	created chan chan time.Time
}

func (clock manualClock) After(time.Duration) <-chan time.Time {
	timer := make(chan time.Time, 1)
	clock.created <- timer
	return timer
}

func startSettle(ctx context.Context, caughtUp, changed chan struct{}) (manualClock, chan bool) {
	clock := manualClock{created: make(chan chan time.Time)}
	result := make(chan bool, 1)
	go func() { result <- Settle(ctx, clock, Quiet, caughtUp, changed) }()
	return clock, result
}

func expectPending(t *testing.T, result chan bool) {
	t.Helper()
	select {
	case got := <-result:
		t.Fatalf("settled early: %v", got)
	default:
	}
}

func TestSettleWaitsForTheSourceThenForTheStoreToGoQuiet(t *testing.T) {
	caughtUp, changed := make(chan struct{}), make(chan struct{})
	clock, result := startSettle(context.Background(), caughtUp, changed)
	changed <- struct{}{} // stored before the source caught up: no timer yet
	expectPending(t, result)
	close(caughtUp)
	first := <-clock.created
	changed <- struct{}{} // another message stored: the quiet period restarts
	second := <-clock.created
	first <- time.Time{}
	expectPending(t, result)
	second <- time.Time{}
	if !<-result {
		t.Fatal("a source that caught up and went quiet must report caught up")
	}
}

func TestSettleEndsAtTheDeadlineWithoutTheSource(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	_, result := startSettle(ctx, make(chan struct{}), make(chan struct{}))
	cancel()
	if <-result {
		t.Fatal("a source that never caught up must not report caught up")
	}
	caughtUp := make(chan struct{})
	close(caughtUp)
	ctx, cancel = context.WithCancel(context.Background())
	clock, result := startSettle(ctx, caughtUp, make(chan struct{}))
	<-clock.created
	cancel()
	if !<-result {
		t.Fatal("a deadline while the store is still busy keeps caught up")
	}
}

func message(chat string, sequence int64, text string) readmodel.Notification {
	name := "Ben Tan"
	return readmodel.Notification{Sequence: sequence, ChatKey: chat, SenderName: &name, Group: true, Text: text,
		SentAt: "2026-10-14T08:00:0" + strconv.FormatInt(sequence%10, 10) + "Z"}
}

func TestBuildGroupsChatsNewestFirstWithLinesOldestFirst(t *testing.T) {
	falcon := "Project Falcon"
	page := readmodel.Notifications{Last: 42, Messages: []readmodel.Notification{
		message("falcon", 9, "third"), message("aisha", 8, ""), message("falcon", 7, "first"),
	}}
	page.Messages[0].ChatTitle, page.Messages[2].ChatTitle = &falcon, &falcon
	page.Messages[1].SenderName, page.Messages[1].Group, page.Messages[1].Media = nil, false, true
	batch := Build("whatsapp", page, true)
	if batch.Version != 1 || batch.Network != "whatsapp" || batch.Cursor != "42" || !batch.CaughtUp || batch.More {
		t.Fatalf("batch header: %+v", batch)
	}
	if len(batch.Chats) != 2 {
		t.Fatalf("chats: %+v", batch.Chats)
	}
	group, direct := batch.Chats[0], batch.Chats[1]
	if group.ChatKey != "falcon" || group.Title != "Project Falcon" || !group.Group || len(group.Lines) != 2 ||
		group.Lines[0].Text != "first" || group.Lines[1].Text != "third" || group.Lines[1].Sender != "Ben Tan" {
		t.Fatalf("group chat: %+v", group)
	}
	if group.Lines[0].SentAtMs != time.Date(2026, 10, 14, 8, 0, 7, 0, time.UTC).UnixMilli() {
		t.Fatalf("line time: %d", group.Lines[0].SentAtMs)
	}
	if direct.Title != "Unknown sender" || direct.Group || direct.Lines[0].Text != "Attachment" || direct.Lines[0].Sender != "Unknown sender" {
		t.Fatalf("unnamed direct chat with media: %+v", direct)
	}
}

func TestBuildBoundsChatsAndLines(t *testing.T) {
	var messages []readmodel.Notification
	for index := range MaxPerChat + 2 {
		messages = append(messages, message("busy", int64(100-index), "line "+strconv.Itoa(index)))
	}
	for index := range MaxChats {
		messages = append(messages, message("chat-"+strconv.Itoa(index), int64(50-index), "hello"))
	}
	batch := Build("whatsapp", readmodel.Notifications{Messages: messages}, false)
	if len(batch.Chats) != MaxChats || !batch.More || batch.CaughtUp {
		t.Fatalf("bounded chats: %d, more %v", len(batch.Chats), batch.More)
	}
	busy := batch.Chats[0].Lines
	if len(busy) != MaxPerChat || busy[len(busy)-1].Text != "line 0" || busy[0].Text != "line "+strconv.Itoa(MaxPerChat-1) {
		t.Fatalf("busy chat keeps its newest lines oldest first: %+v", busy)
	}
	if unixMillis("not a time") != 0 {
		t.Fatal("an unreadable time must be zero")
	}
	if empty := Build("whatsapp", readmodel.Notifications{}, true); empty.Chats == nil || len(empty.Chats) != 0 || empty.Cursor != "0" {
		t.Fatalf("empty pass: %+v", empty)
	}
}

func TestOutcomeNamesThePassByTheFirstReasonThatHolds(t *testing.T) {
	one := []readmodel.Notification{message("aisha", 1, "Are you coming?")}
	// Every lower reason holds in each case too, so each case shows that its reason comes first.
	all := readmodel.Left{Own: 1, History: 1, Muted: 1, Read: 1}
	everything := localmatrix.Delivered{Receipts: 1, ReadsElsewhere: 1, Undecryptable: 1, Reactions: 1}
	noUndecryptable := localmatrix.Delivered{Receipts: 1, ReadsElsewhere: 1, Reactions: 1}
	failed := errors.New("count failed")
	for _, tc := range []struct {
		page      readmodel.Notifications
		live      Live
		delivered localmatrix.Delivered
		caughtUp  bool
		want      string
	}{
		{readmodel.Notifications{Messages: append(one, one...), Left: all, CountFailed: failed}, Live{Shown: 1}, everything, false, OutcomeShown},
		// The one message the pass read is the undecryptable one's notice; a live pass showed another.
		{readmodel.Notifications{Messages: one, Left: all, CountFailed: failed}, Live{Shown: 1}, everything, false, OutcomeShownLive},
		{readmodel.Notifications{Left: all, CountFailed: failed}, Live{Shown: 1}, noUndecryptable, false, OutcomeShownLive},
		{readmodel.Notifications{Messages: one, Left: all, CountFailed: failed}, Live{}, everything, false, OutcomeUndecryptable},
		{readmodel.Notifications{Left: all, CountFailed: failed}, Live{}, noUndecryptable, false, OutcomeTimedOut},
		{readmodel.Notifications{Left: all, CountFailed: failed}, Live{}, noUndecryptable, true, OutcomeReaction},
		// A pass that could not count what it left out knows no lower reason, nor does one after a live pass that could not.
		{readmodel.Notifications{Left: all, CountFailed: failed}, Live{}, localmatrix.Delivered{Receipts: 1, ReadsElsewhere: 1}, true, OutcomeUncounted},
		{readmodel.Notifications{Left: all}, Live{Uncounted: true}, localmatrix.Delivered{Receipts: 1, ReadsElsewhere: 1}, true, OutcomeUncounted},
		{readmodel.Notifications{Left: all}, Live{}, localmatrix.Delivered{Receipts: 1, ReadsElsewhere: 1}, true, OutcomeMuted},
		// What the live passes left out counts as the push pass's own.
		{readmodel.Notifications{}, Live{Left: all}, localmatrix.Delivered{Receipts: 1, ReadsElsewhere: 1}, true, OutcomeMuted},
		{readmodel.Notifications{Left: readmodel.Left{Own: 1, History: 1, Read: 1}}, Live{}, localmatrix.Delivered{Receipts: 1}, true, OutcomeReadElsewhere},
		{readmodel.Notifications{Left: readmodel.Left{Own: 1, History: 1}}, Live{}, localmatrix.Delivered{Receipts: 1, ReadsElsewhere: 1}, true, OutcomeReadElsewhere},
		{readmodel.Notifications{Left: readmodel.Left{Own: 1, History: 1}}, Live{}, localmatrix.Delivered{Receipts: 1}, true, OutcomeOwnMessage},
		{readmodel.Notifications{Left: readmodel.Left{History: 1}}, Live{}, localmatrix.Delivered{Receipts: 1}, true, OutcomeReceipt},
		{readmodel.Notifications{Left: readmodel.Left{History: 1}}, Live{}, localmatrix.Delivered{}, true, OutcomeHistory},
		{readmodel.Notifications{}, Live{}, localmatrix.Delivered{}, true, OutcomeNothing},
	} {
		if got := Outcome(tc.page, tc.live, tc.delivered, tc.caughtUp); got != tc.want {
			t.Errorf("Outcome(%d messages, %+v, count failed %v, %+v, %+v, caught up %v) = %q, want %q",
				len(tc.page.Messages), tc.page.Left, tc.page.CountFailed != nil, tc.live, tc.delivered, tc.caughtUp, got, tc.want)
		}
	}
}

func TestPreviewKeepsOneBoundedLine(t *testing.T) {
	if got := Preview("  Lunch\n on\tThursday?  ", false); got != "Lunch on Thursday?" {
		t.Fatalf("whitespace: %q", got)
	}
	if got := Preview("明天的会议几点开始？", false); got != "明天的会议几点开始？" {
		t.Fatalf("Chinese text: %q", got)
	}
	long := Preview(strings.Repeat("会", PreviewRunes+5), false)
	if runes := []rune(long); len(runes) != PreviewRunes || !strings.HasSuffix(long, "…") {
		t.Fatalf("long preview has %d runes: %q", len(runes), long)
	}
	if Preview("", true) != "Attachment" || Preview(" \n", false) != "Message" {
		t.Fatal("empty previews")
	}
}
