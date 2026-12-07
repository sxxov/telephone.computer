package app

import (
	"context"
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// InboxWindow is how many chats the app's first screen of the list asks for.
const InboxWindow = 100

// errInboxRead ends the list's stream once its first snapshot is read.
var errInboxRead = errors.New("the list's first snapshot is read")

// ReadInbox reads the chat list as the app first draws it, through inbox: the stream's first snapshot of the list
// (every account's unarchived chats), in the order the core gives it.
func ReadInbox(t testing.TB, inbox corev1.InboxService) []*corev1.InboxRow {
	t.Helper()
	var rows []*corev1.InboxRow
	err := inbox.ObserveInbox(context.Background(), &corev1.ObserveInboxRequest{Filter: corev1.InboxFilter_INBOX_FILTER_ALL, Limit: InboxWindow},
		func(update *corev1.ObserveInboxResponse) error {
			if !update.GetSnapshot() {
				return nil
			}
			rows = update.GetRows()
			return errInboxRead
		})
	if !errors.Is(err, errInboxRead) {
		t.Fatalf("ObserveInbox = %v; want its snapshot", err)
	}
	return rows
}
