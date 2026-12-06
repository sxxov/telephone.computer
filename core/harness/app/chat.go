package app

import (
	"context"
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// errChatRead ends a chat's stream once its first snapshot is read.
var errChatRead = errors.New("the chat's first snapshot is read")

// ReadChat reads the chat key names as its conversation's bar first draws it, through chat: the one row of the
// stream's first snapshot, or nil once the chat is gone.
func ReadChat(t testing.TB, chat corev1.ChatService, key string) *corev1.ChatRow {
	t.Helper()
	var row *corev1.ChatRow
	err := chat.ObserveChat(context.Background(), &corev1.ObserveChatRequest{ChatKey: key},
		func(update *corev1.ObserveChatResponse) error {
			if rows := update.GetRows(); len(rows) > 0 {
				row = rows[0]
			}
			return errChatRead
		})
	if !errors.Is(err, errChatRead) {
		t.Fatalf("ObserveChat of %s = %v; want its snapshot", key, err)
	}
	return row
}
