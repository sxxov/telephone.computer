package app

import (
	"context"
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// timelineWindow is how many rows the app's first screen of a timeline asks for.
const timelineWindow = 50

// errTimelineRead ends a timeline's stream once its first snapshot is read.
var errTimelineRead = errors.New("the timeline's first snapshot is read")

// ReadTimeline reads the timeline of the chat key names as the app first draws it, through chat: the stream's first
// snapshot of its newest rows, oldest first. A stream that fails marks t failed and reads no row; it never stops t, so
// a test's observer may read a timeline from a goroutine of its own.
func ReadTimeline(t testing.TB, chat corev1.ChatService, key string) []*corev1.TimelineRow {
	t.Helper()
	var rows []*corev1.TimelineRow
	err := chat.ObserveTimeline(context.Background(), &corev1.ObserveTimelineRequest{ChatKey: key,
		Limit: timelineWindow}, func(update *corev1.ObserveTimelineResponse) error {
		if !update.GetSnapshot() {
			return nil
		}
		rows = update.GetRows()
		return errTimelineRead
	})
	if !errors.Is(err, errTimelineRead) {
		t.Errorf("ObserveTimeline of %s = %v; want its snapshot", key, err)
	}
	return rows
}
