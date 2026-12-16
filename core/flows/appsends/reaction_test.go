package appsends_test

import (
	"fmt"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay/player"
)

// A reaction the user makes while the app is away shows on the message at once, and reaches WhatsApp once the app is
// back: the phone takes nothing while the account is disconnected, one reaction at the next Foreground, and nothing
// again after it. The message shows the user's reaction throughout.
func TestAReactionMadeWhileTheAccountIsDisconnectedShowsAtOnceAndGoesOnceAtTheNextConnection(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, phone.ReadRecordedCase(t, "app-sends"))
		opener := a.readOpenerKey()
		a.reactTo(opener, "👍")
		synctest.Wait()
		if got := a.describeReactions(opener); got != "👍1 mine" {
			t.Errorf("at the tap the message shows reactions %q, want the user's 👍", got)
		}
		if sends := a.server.ListSends(); len(sends) > 0 {
			t.Fatalf("the phone took %d messages while the account was disconnected, want none", len(sends))
		}

		for range 2 {
			if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
		}
		if got := describeSentReactions(a.server.ListSends()); got != "👍" {
			t.Errorf("after two Foregrounds the phone took reactions %q, want the 👍 once", got)
		}
		if got := a.describeReactions(opener); got != "👍1 mine" {
			t.Errorf("once WhatsApp took it the message shows reactions %q, want the user's 👍", got)
		}
	})
}

// A reaction made while the app is away survives the core's end: the core started again over the same files shows it
// on the message, and sends it once at its first Foreground.
func TestAReactionMadeBeforeTheCoreEndedShowsAfterItAndGoesOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, phone.ReadRecordedCase(t, "app-sends"))
		opener := a.readOpenerKey()
		a.reactTo(opener, "👍")
		synctest.Wait()
		if err := a.core.Close(); err != nil {
			t.Fatal(err)
		}
		a.startCore(whatsapp.New())
		synctest.Wait()
		if got := a.describeReactions(opener); got != "👍1 mine" {
			t.Errorf("after the restart the message shows reactions %q, want the user's 👍", got)
		}
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := describeSentReactions(a.server.ListSends()); got != "👍" {
			t.Errorf("after the first Foreground the phone took reactions %q, want the 👍 once", got)
		}
		if got := a.describeReactions(opener); got != "👍1 mine" {
			t.Errorf("once WhatsApp took it the message shows reactions %q, want the user's 👍", got)
		}
	})
}

// A reaction made in a core just started, before its account has reported a connection, shows at once and waits for
// it as a send does: bridgev2 hands it to no network while the login is not logged in, and it goes once the first
// Foreground has connected the account, once.
func TestAReactionMadeBeforeTheAccountHasConnectedShowsAndGoesOnceItHas(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, phone.ReadRecordedCase(t, "app-sends"))
		opener := a.readOpenerKey()
		if err := a.core.Close(); err != nil {
			t.Fatal(err)
		}
		a.startCore(whatsapp.New())
		synctest.Wait()
		a.reactTo(opener, "👍")
		synctest.Wait()
		if got := a.describeReactions(opener); got != "👍1 mine" {
			t.Errorf("before the account connected the message shows reactions %q, want the user's 👍", got)
		}
		if sends := a.server.ListSends(); len(sends) > 0 {
			t.Fatalf("the phone took %d messages before the account connected, want none", len(sends))
		}
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := describeSentReactions(a.server.ListSends()); got != "👍" {
			t.Errorf("after the first Foreground the phone took reactions %q, want the 👍 once", got)
		}
		if got := a.describeReactions(opener); got != "👍1 mine" {
			t.Errorf("once WhatsApp took it the message shows reactions %q, want the user's 👍", got)
		}
	})
}

// Two reactions to one message in quick succession leave the second on it, however late WhatsApp answers the first:
// the second shows at its tap, goes only once the first is answered, and stands, as WhatsApp keeps one reaction of a
// sender to a message.
func TestTheSecondOfTwoQuickReactionsIsTheOneThatStands(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		opener := a.readOpenerKey()
		a.server.HoldNextSend()
		a.reactTo(opener, "👍")
		a.reactTo(opener, "😂")
		synctest.Wait()
		if got := a.describeReactions(opener); got != "😂1 mine" {
			t.Errorf("at the second tap the message shows reactions %q, want the user's 😂 alone", got)
		}
		if got := describeSentReactions(a.server.ListSends()); got != "👍" {
			t.Errorf("while WhatsApp holds the first the phone took reactions %q, want the 👍 alone", got)
		}

		a.server.AnswerSend(time.Now())
		synctest.Wait()
		if got := describeSentReactions(a.server.ListSends()); got != "😂" {
			t.Errorf("once the first was answered the phone took reactions %q, want the 😂", got)
		}
		if got := a.describeReactions(opener); got != "😂1 mine" {
			t.Errorf("once WhatsApp took both the message shows reactions %q, want the user's 😂 alone", got)
		}
	})
}

// A reaction the user takes back while the app is away leaves the message at once, and WhatsApp is told at the next
// Foreground.
func TestAReactionTakenBackWhileTheAccountIsDisconnectedLeavesAtOnceAndGoesAtTheNextConnection(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		opener := a.readOpenerKey()
		a.reactTo(opener, "👍")
		synctest.Wait()
		if got := describeSentReactions(a.server.ListSends()); got != "👍" {
			t.Fatalf("the phone took reactions %q, want the 👍", got)
		}
		if _, err := a.core.Services.Lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if _, err := a.core.Services.Message.Unreact(t.Context(), &corev1.UnreactRequest{MessageKey: opener,
			Emoji: "👍"}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := a.describeReactions(opener); got != "" {
			t.Errorf("once taken back the message shows reactions %q, want none at once", got)
		}
		if sends := a.server.ListSends(); len(sends) > 0 {
			t.Fatalf("the phone took %d messages while the account was disconnected, want none", len(sends))
		}
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := describeSentReactions(a.server.ListSends()); got != "-" {
			t.Errorf("after the next Foreground the phone took reactions %q, want the removal once", got)
		}
		if got := a.describeReactions(opener); got != "" {
			t.Errorf("once WhatsApp took the removal the message shows reactions %q, want none", got)
		}
	})
}

// readOpenerKey returns the key of the phone's text that opened the account's own chat: a message WhatsApp holds.
func (a *appSends) readOpenerKey() string {
	return app.ReadTimeline(a.t, a.core.Services.Chat, a.chat)[0].GetKey()
}

// reactTo has the app react with emoji to the row key names, and fails the case unless the core queued it.
func (a *appSends) reactTo(key, emoji string) {
	done, err := a.core.Services.Message.React(a.t.Context(), &corev1.ReactRequest{MessageKey: key, Emoji: emoji})
	if err != nil || done.GetQueued() == nil {
		a.t.Fatalf("React %s = queued %t (%v), want it queued", emoji, done.GetQueued() != nil, err)
	}
}

// describeReactions returns the reactions the row key names shows, each as its emoji and count, and "mine" where the
// user's own is among them.
func (a *appSends) describeReactions(key string) string {
	for _, row := range app.ReadTimeline(a.t, a.core.Services.Chat, a.chat) {
		if row.GetKey() != key {
			continue
		}
		var out string
		for i, reaction := range row.GetReactions() {
			if i > 0 {
				out += ", "
			}
			out += fmt.Sprintf("%s%d", reaction.GetEmoji(), reaction.GetCount())
			if reaction.GetMine() {
				out += " mine"
			}
		}
		return out
	}
	a.t.Fatalf("the chat holds no row %s", key)
	return ""
}

// describeSentReactions returns the reactions among sends, in the order the phone took them, each as its emoji and a
// removal as "-".
func describeSentReactions(sends []player.Send) string {
	var out string
	for _, sent := range sends {
		reaction := sent.Message.GetReactionMessage()
		switch {
		case sent.Type != "reaction":
			out += "?"
		case reaction.GetText() == "":
			out += "-"
		default:
			out += reaction.GetText()
		}
	}
	return out
}
