package app

import (
	"context"
	"errors"
	"testing"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// errDraftRead ends a draft's stream once its first snapshot is read.
var errDraftRead = errors.New("the draft's first snapshot is read")

// ReadDraft reads the draft of the chat key names as the composer first draws it, through chat: the one row of the
// stream's first snapshot, or nil once the chat is gone. A stream that fails marks t failed and reads nil; it never
// stops t, so a test's observer may read a draft from a goroutine of its own.
func ReadDraft(t testing.TB, chat corev1.ChatService, key string) *corev1.Draft {
	t.Helper()
	var draft *corev1.Draft
	err := chat.ObserveDraft(context.Background(), &corev1.ObserveDraftRequest{ChatKey: key},
		func(update *corev1.ObserveDraftResponse) error {
			if rows := update.GetRows(); len(rows) > 0 {
				draft = rows[0]
			}
			return errDraftRead
		})
	if !errors.Is(err, errDraftRead) {
		t.Errorf("ObserveDraft of %s = %v; want its snapshot", key, err)
	}
	return draft
}
