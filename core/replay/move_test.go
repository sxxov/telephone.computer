package replay

import (
	"strconv"
	"testing"
	"time"

	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// A scrubbed time moves from Epoch onto the replay's start, keeping its distance from Epoch, whether a Go time, Unix
// seconds or milliseconds, and whether before or after Epoch; an id, a count and a time that is no scrubbed one stay.
func TestMoveTimesMovesEachScrubbedTimeOntoTheStart(t *testing.T) {
	t.Parallel()
	start := time.Date(2026, time.December, 16, 9, 0, 0, 0, time.UTC)
	hourAfter, dayBefore := Epoch.Add(time.Hour), Epoch.Add(-24*time.Hour)
	chunk := &waHistorySync.HistorySync{
		SyncType:   waHistorySync.HistorySync_RECENT.Enum(),
		ChunkOrder: proto.Uint32(3),
		Conversations: []*waHistorySync.Conversation{{
			ID:                    proto.String("120363000000000001@g.us"),
			ConversationTimestamp: proto.Uint64(uint64(hourAfter.Unix())),
			UnreadCount:           proto.Uint32(2),
			Messages: []*waHistorySync.HistorySyncMsg{{
				MsgOrderID: proto.Uint64(4102444800123),
				Message: &waWeb.WebMessageInfo{
					MessageTimestamp:    proto.Uint64(uint64(dayBefore.Unix())),
					MessageC2STimestamp: proto.Uint64(uint64(hourAfter.UnixMilli())),
				},
			}},
		}},
	}
	moved, ok := MoveTimes(chunk, start).(*waHistorySync.HistorySync)
	if !ok {
		t.Fatalf("MoveTimes returned a %T", moved)
	}
	conv := moved.GetConversations()[0]
	message := conv.GetMessages()[0]
	for _, check := range []struct {
		name      string
		got, want uint64
	}{
		{"a conversation's time, in seconds", conv.GetConversationTimestamp(), uint64(start.Add(time.Hour).Unix())},
		{"a message's time, a day before Epoch", message.GetMessage().GetMessageTimestamp(),
			uint64(start.Add(-24 * time.Hour).Unix())},
		{"a time in milliseconds", message.GetMessage().GetMessageC2STimestamp(),
			uint64(start.Add(time.Hour).UnixMilli())},
		{"an id", message.GetMsgOrderID(), 4102444800123},
		{"a count", uint64(conv.GetUnreadCount()), 2},
		{"a chunk's order", uint64(moved.GetChunkOrder()), 3},
	} {
		if check.got != check.want {
			t.Errorf("%s is %d; want %d", check.name, check.got, check.want)
		}
	}
	if chunk.GetConversations()[0].GetConversationTimestamp() != uint64(hourAfter.Unix()) {
		t.Error("MoveTimes changed the value it was given")
	}

	scrubbed := &events.Message{Info: types.MessageInfo{ID: "3EB0", Timestamp: hourAfter}}
	if got := MoveTimes(scrubbed, start).(*events.Message).Info.Timestamp; !got.Equal(start.Add(time.Hour)) {
		t.Errorf("a message's info is dated %s; want %s", got, start.Add(time.Hour))
	}
	unscrubbed := &events.Message{Info: types.MessageInfo{Timestamp: start}}
	if got := MoveTimes(unscrubbed, start).(*events.Message).Info.Timestamp; !got.Equal(start) {
		t.Errorf("a time that is no scrubbed one moved to %s", got)
	}
}

// An integer the scrubber kept stays, though it reads as a time in the years a scrubbed one falls in: an opaque
// colour's ARGB reads as seconds in 2105.
func TestMoveTimesKeepsAnIntegerTheScrubberKept(t *testing.T) {
	t.Parallel()
	start := time.Date(2026, time.December, 16, 9, 0, 0, 0, time.UTC)
	const teal, white = 0xFF128C7E, 0xFFFFFFFF
	text := &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{TextArgb: proto.Uint32(white),
		BackgroundArgb: proto.Uint32(teal)}}
	moved := MoveTimes(text, start).(*waE2E.Message).GetExtendedTextMessage()
	if moved.GetTextArgb() != white || moved.GetBackgroundArgb() != teal {
		t.Errorf("the colours are %#x on %#x; want %#x on %#x", moved.GetTextArgb(), moved.GetBackgroundArgb(),
			uint32(white), uint32(teal))
	}
}

// A time a stanza holds as digits in a string, its attribute "t", is rebased by the scrubber and moved by a replay
// onto the start, at its distance from the recording's base; so is one in a field timePaths names, as the scrubber
// rebases it too.
func TestMoveTimesMovesAStringTimeTheScrubberRebased(t *testing.T) {
	t.Parallel()
	start := time.Date(2026, time.December, 16, 9, 0, 0, 0, time.UTC)
	recorded := strconv.FormatInt(realTime.Unix(), 10)
	want := strconv.FormatInt(start.Add(realTime.Sub(testBase)).Unix(), 10)
	scrubber := NewScrubber(testKey, testBase)
	stanza := scrubber.Scrub(&waBinary.Node{Tag: "message", Attrs: waBinary.Attrs{"t": recorded}}).(*waBinary.Node)
	if got := MoveTimes(stanza, start).(*waBinary.Node).Attrs["t"]; got != want {
		t.Errorf("a stanza's time %s replays as %v; want %s", recorded, got, want)
	}
	named := field{path: formatFieldPath(&waSyncAction.CustomerDataAction{}, "lastOrder"), name: "lastOrder", index: -1}
	if got := (timeMover{start: start}).visitString(scrubber.visitString(recorded, named), named); got != want {
		t.Errorf("a time in a field timePaths names, %s, replays as %s; want %s", recorded, got, want)
	}
}
