package appsends_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"testing/synctest"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/harness/sink"
)

// What the user half-typed is the core's, not the screen's. A draft and the row it replies to are still there in a
// core started again over the same files, as after a kill. Its send then empties the draft: the timeline never shows
// the send's row while the draft still holds its text, and the draft never shows empty while the timeline lacks the
// row. Each observer checks the other's stream as it takes an update, so a check reads the commit the update came from
// or a later one. Two writes in a row commit before an observer reads, so no observer can tell them from one; that the
// delete shares the row's own write is bridge's outbox test's to show, by a refusal that rolls both back.
func TestADraftSurvivesARestartAndItsSendClearsItInTheWriteThatMakesItsRow(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		opener := app.ReadTimeline(t, a.core.Services.Chat, a.chat)[0].GetKey()
		written := &corev1.SetDraftRequest{ChatKey: a.chat, Text: sink.Sentinel, ReplyToKey: opener, Revision: 1}
		if answer, err := a.core.Services.Chat.SetDraft(t.Context(), written); err != nil || answer.GetKept() == nil {
			t.Fatalf("SetDraft answered kept %t (%v), want it kept", answer.GetKept() != nil, err)
		}
		synctest.Wait()
		killed := a.core
		if err := killed.Close(); err != nil {
			t.Fatal(err)
		}
		a.startCore(whatsapp.New())
		synctest.Wait()
		chat := a.core.Services.Chat
		if got := app.ReadDraft(t, chat, a.chat); got.GetText() != sink.Sentinel || got.GetReplyToKey() != opener ||
			got.GetRevision() != 1 {
			t.Fatalf("after a restart the draft holds the text written %t, reply %t, revision %d; want the write's",
				got.GetText() == sink.Sentinel, got.GetReplyToKey() == opener, got.GetRevision())
		}

		stop := watchDraftBesideRows(t, chat, a.chat)
		sent, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel,
			ReplyToKey: opener})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		synctest.Wait()
		seen := stop()
		if !seen.row || !seen.emptied {
			t.Errorf("the observers saw the send's row %t and the draft emptied %t; want both", seen.row, seen.emptied)
		}
		if got := app.ReadDraft(t, chat, a.chat); got.GetText() != "" || got.GetReplyToKey() != "" ||
			got.GetRevision() != 0 {
			t.Errorf("after the send the draft holds text %t, reply %t, revision %d; want none", got.GetText() != "",
				got.GetReplyToKey() != "", got.GetRevision())
		}
	})
}

// drafted is what watchDraftBesideRows's observers saw.
type drafted struct {
	row     bool // the timeline showed a row it did not open with
	emptied bool // the draft went from holding text to holding none
}

// watchDraftBesideRows observes the chat's timeline and its draft, each in a goroutine of its own, until the function
// it returns is called, which ends both and returns what they saw. As the timeline shows a row it did not open with,
// the draft must hold no text; as the draft goes empty, the timeline must show a row it did not open with.
func watchDraftBesideRows(t *testing.T, chat corev1.ChatService, key string) func() drafted {
	opened := map[string]bool{}
	for _, row := range app.ReadTimeline(t, chat, key) {
		opened[row.GetKey()] = true
	}
	ctx, cancel := context.WithCancel(t.Context())
	var mu sync.Mutex
	var seen drafted
	var observers sync.WaitGroup
	observers.Go(func() {
		err := chat.ObserveTimeline(ctx, &corev1.ObserveTimelineRequest{ChatKey: key, Limit: 50},
			func(update *corev1.ObserveTimelineResponse) error {
				for _, row := range update.GetRows() {
					if opened[row.GetKey()] {
						continue
					}
					if app.ReadDraft(t, chat, key).GetText() != "" {
						t.Error("the timeline shows the send's row while the draft still holds its text")
					}
					mu.Lock()
					seen.row = true
					mu.Unlock()
				}
				return nil
			})
		if !errors.Is(err, context.Canceled) {
			t.Errorf("ObserveTimeline ended with %v, want it cancelled", err)
		}
	})
	observers.Go(func() {
		held := false
		err := chat.ObserveDraft(ctx, &corev1.ObserveDraftRequest{ChatKey: key},
			func(update *corev1.ObserveDraftResponse) error {
				for _, draft := range update.GetRows() {
					if draft.GetText() != "" {
						held = true
						continue
					}
					if !held {
						continue
					}
					if len(app.ReadTimeline(t, chat, key)) != len(opened)+1 {
						t.Error("the draft shows empty while the timeline lacks the send's row")
					}
					mu.Lock()
					seen.emptied = true
					mu.Unlock()
				}
				return nil
			})
		if !errors.Is(err, context.Canceled) {
			t.Errorf("ObserveDraft ended with %v, want it cancelled", err)
		}
	})
	synctest.Wait()
	return func() drafted {
		cancel()
		observers.Wait()
		mu.Lock()
		defer mu.Unlock()
		return seen
	}
}
