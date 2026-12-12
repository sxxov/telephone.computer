package appsends_test

import (
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
	"telephone.computer/shared/harness/sink"
)

// A text sent while the app is away, its account disconnected, waits for the network as WhatsApp's clock does, and goes
// once the app comes back: the person opens the app, leaves it until Background disconnects the account, and sends.
// The row waits and the phone takes nothing; at the next Foreground the phone takes it once and the row is sent.
func TestASendWhileTheAccountIsDisconnectedWaitsForTheNextConnection(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		lifecycle, chat := a.core.Services.Lifecycle, a.core.Services.Chat
		if _, err := lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		// With no deadline the core disconnects at once.
		if _, err := lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()

		a.server.AnswerSend(time.Now())
		sent, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		synctest.Wait()
		key := sent.GetQueued().GetKey()
		if got := a.readRowStatus(key); got != corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK {
			t.Fatalf("a send while the account is disconnected is %s, want it waiting for the network", got)
		}
		if took := a.server.ListSends(); len(took) > 0 {
			t.Fatalf("the phone took %d messages while the account was disconnected, want none", len(took))
		}

		if _, err := lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if took := a.server.ListSends(); len(took) != 1 {
			t.Errorf("after the next Foreground the phone took %d messages, want the waiting send once", len(took))
		}
		if got := a.readRowStatus(key); got != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Errorf("after the next Foreground the send is %s, want it sent", got)
		}
	})
}

// A text sent in the foreground while the OS reports no network waits for it, and goes once the network is back: the
// lifecycle resets the connection made on the old network, and the outbox hands the text over once the new one is
// proved up. The phone takes nothing while offline, and the text exactly once after.
func TestASendWhileTheDeviceIsOfflineGoesOnceTheNetworkReturns(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		lifecycle, chat := a.core.Services.Lifecycle, a.core.Services.Chat
		if _, err := lifecycle.NetworkChanged(t.Context(), &corev1.NetworkChangedRequest{Online: false}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()

		a.server.AnswerSend(time.Now())
		sent, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		synctest.Wait()
		key := sent.GetQueued().GetKey()
		if got := a.readRowStatus(key); got != corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK {
			t.Fatalf("a send while offline is %s, want it waiting for the network", got)
		}
		if took := a.server.ListSends(); len(took) > 0 {
			t.Fatalf("the phone took %d messages while offline, want none", len(took))
		}

		if _, err := lifecycle.NetworkChanged(t.Context(), &corev1.NetworkChangedRequest{Online: true}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if took := a.server.ListSends(); len(took) != 1 {
			t.Errorf("once the network returned the phone took %d messages, want the waiting send once", len(took))
		}
		if got := a.readRowStatus(key); got != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Errorf("once the network returned the send is %s, want it sent", got)
		}
	})
}

// readRowStatus returns the status of the row of the case's chat that key names, failing the case if the chat holds
// none.
func (a *appSends) readRowStatus(key string) corev1.MessageStatus {
	for _, row := range app.ReadTimeline(a.t, a.core.Services.Chat, a.chat) {
		if row.GetKey() == key {
			return row.GetStatus()
		}
	}
	a.t.Fatalf("the chat holds no row %s", key)
	return corev1.MessageStatus_MESSAGE_STATUS_UNKNOWN
}
