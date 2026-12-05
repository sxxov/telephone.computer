package app

import (
	"context"
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// TimelineWindow is how many rows the app's first screen of a timeline asks for.
const TimelineWindow = 50

// errTimelineRead ends a timeline's stream once its first snapshot is read.
var errTimelineRead = errors.New("the timeline's first snapshot is read")

// ReadTimeline reads the timeline of the chat key names as the app first draws it, through chat: the stream's first
// snapshot of its newest rows, oldest first.
func ReadTimeline(t testing.TB, chat corev1.ChatService, key string) []*corev1.TimelineRow {
	t.Helper()
	var rows []*corev1.TimelineRow
	err := chat.ObserveTimeline(context.Background(), &corev1.ObserveTimelineRequest{ChatKey: key,
		Limit: TimelineWindow}, func(update *corev1.ObserveTimelineResponse) error {
		if !update.GetSnapshot() {
			return nil
		}
		rows = update.GetRows()
		return errTimelineRead
	})
	if !errors.Is(err, errTimelineRead) {
		t.Fatalf("ObserveTimeline of %s = %v; want its snapshot", key, err)
	}
	return rows
}
