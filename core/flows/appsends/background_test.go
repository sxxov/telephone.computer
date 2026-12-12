package appsends_test

import (
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/harness/sink"
)

// osDeadline is the deadline the OS gives Background in these cases, shorter than the grace, so it ends the grace.
const osDeadline = 4 * time.Second

// A photo still uploading when the person leaves the app is sent if its upload ends within Background's grace: the
// connections stay for the grace, so the grace is the outbox's flush.
func TestAPhotoUploadingWhenTheAppLeavesIsSentWithinTheGrace(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a, photo, release, answered := sendPhotoThenLeave(t)
		time.Sleep(osDeadline / 4)
		release()
		synctest.Wait()
		if sends := a.server.ListSends(); len(sends) != 1 {
			t.Errorf("the phone took %d messages once the upload ended within the grace, want the photo once", len(sends))
		}
		if got := a.readRowStatus(photo); got != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Errorf("the photo is %s, want sent", got)
		}
		time.Sleep(osDeadline)
		if err := <-answered; err != nil {
			t.Fatal(err)
		}
	})
}

// A photo still uploading when Background's grace ends is cut off: Background disconnects on time (RFC §5.6), the
// photo fails retryable once its upload ends, and the phone takes nothing of it. A text sent to the chat within the
// grace, queued behind the photo, waits for the network once the outbox holds the account, and goes once at the next
// Foreground.
func TestAPhotoStillUploadingWhenTheGraceEndsFailsRetryable(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a, photo, release, answered := sendPhotoThenLeave(t)
		a.server.AnswerSend(time.Now())
		sent, err := a.core.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		text := sent.GetQueued().GetKey()
		time.Sleep(osDeadline + time.Second)
		synctest.Wait()
		select {
		case err := <-answered:
			if err != nil {
				t.Fatal(err)
			}
		default:
			t.Fatal("Background missed its deadline")
		}
		if got := a.readRowStatus(photo); got != corev1.MessageStatus_MESSAGE_STATUS_PENDING {
			t.Errorf("the photo is %s while its upload is held, want pending", got)
		}

		release()
		synctest.Wait()
		if got := a.readRowStatus(photo); got != corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE {
			t.Errorf("the photo cut off by the grace's end is %s, want it failed retryable", got)
		}
		if got := a.readRowStatus(text); got != corev1.MessageStatus_MESSAGE_STATUS_WAITING_NETWORK {
			t.Errorf("the text behind the photo is %s, want it waiting for the network", got)
		}
		if sends := a.server.ListSends(); len(sends) > 0 {
			t.Fatalf("the phone took %d messages after the grace ended, want none", len(sends))
		}

		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		sends := a.server.ListSends()
		if len(sends) != 1 || sends[0].Message.GetConversation()+sends[0].Message.GetExtendedTextMessage().GetText() !=
			sink.Sentinel {
			t.Errorf("after the next Foreground the phone took %d messages, want the waiting text once", len(sends))
		}
		if got := a.readRowStatus(text); got != corev1.MessageStatus_MESSAGE_STATUS_SENT {
			t.Errorf("after the next Foreground the text is %s, want it sent", got)
		}
		if got := a.readRowStatus(photo); got != corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE {
			t.Errorf("after the next Foreground the photo is %s, want it still failed retryable", got)
		}
	})
}

// sendPhotoThenLeave sends a photo in the foreground whose upload the fake holds, and once the upload has begun sends
// Background with a deadline osDeadline away. It returns the photo's key, the release of its upload, which a case may
// call more than once, and Background's answer.
func sendPhotoThenLeave(t *testing.T) (a *appSends, photo string, release func(), answered <-chan error) {
	a = startForegroundSends(t)
	photo, release = sendHeldPhoto(t, a)
	answer := make(chan error, 1)
	deadline := timestamppb.New(time.Now().Add(osDeadline))
	go func() {
		_, err := a.core.Services.Lifecycle.Background(t.Context(), &corev1.BackgroundRequest{Deadline: deadline})
		answer <- err
	}()
	synctest.Wait()
	return a, photo, release, answer
}
