package appsends_test

import (
	"slices"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/phone"
)

// setTyping asks the core to tell the chat the user types, or stops, and waits until the core has nothing left to do.
func (a *appSends) setTyping(typing bool) {
	if _, err := a.core.Services.Chat.SetTyping(a.t.Context(), &corev1.SetTypingRequest{ChatKey: a.chat, Typing: typing}); err != nil {
		a.t.Fatal(err)
	}
	synctest.Wait()
}

// listComposing is the phone's chat states since the last call, as whether each says composing.
func (a *appSends) listComposing() []bool {
	var states []bool
	for _, typing := range a.server.ListTypings() {
		states = append(states, typing.Composing)
	}
	return states
}

// A user who types and stops is seen composing and then paused by the chat's phone, and each keystroke's call within
// the interval says nothing more: the app calls on every keystroke, the phone takes one composing, and the stop goes at
// once, whatever the interval.
func TestTypingReachesTheChatAsComposingThenPausedAndRepeatsWithinTheIntervalAreNotSent(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		a.server.ListTypings()

		a.setTyping(true)
		time.Sleep(time.Second)
		a.setTyping(true)
		time.Sleep(time.Second)
		a.setTyping(true)
		if got := a.listComposing(); !slices.Equal(got, []bool{true}) {
			t.Fatalf("three calls within the interval reached the phone as %v, want one composing", got)
		}
		a.setTyping(false)
		if got := a.listComposing(); !slices.Equal(got, []bool{false}) {
			t.Fatalf("the stop reached the phone as %v, want one paused", got)
		}
		a.setTyping(false)
		if got := a.listComposing(); len(got) > 0 {
			t.Fatalf("a second stop reached the phone as %v, want nothing", got)
		}
		a.setTyping(true)
		if got := a.listComposing(); !slices.Equal(got, []bool{true}) {
			t.Fatalf("typing again right after a stop reached the phone as %v, want composing at once", got)
		}
	})
}

// A user still typing when the network's indicator would lapse has it said again: the phone takes the composing
// that ended, then a new one, as a Matrix homeserver ends a typing that timed out and the client starts it again.
func TestTypingAfterTheIntervalIsSaidAgain(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		a.server.ListTypings()

		a.setTyping(true)
		time.Sleep(time.Minute)
		a.setTyping(true)
		if got := a.listComposing(); !slices.Equal(got, []bool{true, false, true}) {
			t.Fatalf("typing a minute on reached the phone as %v, want composing, paused, composing", got)
		}
	})
}

// Typing is never queued: a user who types while the account is disconnected tells no one, then or at the next
// connection.
func TestTypingWhileTheAccountIsDisconnectedIsDroppedNotQueued(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		a.setTyping(true)
		a.setTyping(false)
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := a.listComposing(); len(got) > 0 {
			t.Fatalf("typing while disconnected reached the phone as %v, want nothing", got)
		}
	})
}
