package appsends_test

import (
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/shared/harness/sink"
)

// The error codes WhatsApp's server answers a message it does not take with, as mautrix-whatsapp reads them: a
// server error, which may pass, and 479, which it reads as the message rejected for good.
const (
	refusedForNow  = 500
	refusedForGood = 479
)

// A text and a photo WhatsApp refused once fail retryable, the photo's file kept, and a Retry sends each again under
// the id it first went under: the phone holds each once, and the photo's file goes only once it is sent. A sent
// message, a Retry repeated, and a message refused for good are refused NOT_RETRYABLE, and the phone takes nothing.
func TestATextAndAPhotoWhatsAppRefusedOnceAreRetriedUnderTheirFirstIDs(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		chat, message := a.core.Services.Chat, a.core.Services.Message

		a.server.RefuseNextSend(refusedForNow)
		sent, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		synctest.Wait()
		text := sent.GetQueued().GetKey()
		a.retryRefusedOnce(text, "the text")

		a.server.RefuseNextSend(refusedForNow)
		file := writeSentFile(t, a.dir, &waE2E.Message{ImageMessage: &waE2E.ImageMessage{
			Mimetype: proto.String("image/jpeg"), Width: proto.Uint32(8), Height: proto.Uint32(8), FileLength: proto.Uint64(512),
		}})
		file.ChatKey = a.chat
		queued, err := chat.SendAttachment(t.Context(), file)
		if err != nil || queued.GetQueued() == nil {
			t.Fatalf("SendAttachment = queued %t (%v), want it queued", queued.GetQueued() != nil, err)
		}
		synctest.Wait()
		photo := queued.GetQueued().GetKey()
		if staged := a.countStagedFiles(); staged != 1 {
			t.Errorf("the refused photo left %d staged files, want its own kept for a Retry", staged)
		}
		a.retryRefusedOnce(photo, "the photo")
		if staged := a.countStagedFiles(); staged != 0 {
			t.Errorf("the retried photo, sent, left %d staged files, want none", staged)
		}

		a.server.RefuseNextSend(refusedForGood)
		sent, err = chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel + " again"})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		synctest.Wait()
		rejected := sent.GetQueued().GetKey()
		if got := a.readRowStatus(rejected); got != corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT {
			t.Fatalf("the text WhatsApp rejected is %s, want it failed for good", got)
		}
		if refused := a.server.ListRefusedSends(); len(refused) != 1 {
			t.Errorf("WhatsApp refused %d messages, want the rejected text", len(refused))
		}
		for what, key := range map[string]string{"the sent text": text, "the sent photo": photo,
			"the rejected text": rejected} {
			res, err := message.Retry(t.Context(), &corev1.RetryRequest{MessageKey: key})
			if err != nil || res.GetRefused().GetReason() != corev1.RetryRefusal_RETRY_REFUSAL_NOT_RETRYABLE {
				t.Errorf("Retry of %s = refused %s (%v), want it refused not retryable", what,
					res.GetRefused().GetReason(), err)
			}
		}
		synctest.Wait()
		if took := a.server.ListSends(); len(took) != 0 {
			t.Errorf("the refused Retries reached the phone with %d messages, want none", len(took))
		}
		if got := a.readRowStatus(rejected); got != corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT {
			t.Errorf("after its refused Retry the rejected text is %s, want it still failed for good", got)
		}
	})
}

// A text Retried while a photo sent after it is still uploading goes once the photo's hand-over ends, in the same
// chat, under its first id: the chat's worker takes a retried send however early its row.
func TestATextRetriedWhileALaterPhotoUploadsGoesAfterIt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		a.server.RefuseNextSend(refusedForNow)
		sent, err := a.core.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("Send = queued %t (%v), want it queued", sent.GetQueued() != nil, err)
		}
		synctest.Wait()
		text := sent.GetQueued().GetKey()
		refused := a.server.ListRefusedSends()
		if len(refused) != 1 {
			t.Fatalf("WhatsApp refused %d messages, want the text", len(refused))
		}

		photo, release := sendHeldPhoto(t, a)
		res, err := a.core.Services.Message.Retry(t.Context(), &corev1.RetryRequest{MessageKey: text})
		if err != nil || res.GetQueued() == nil {
			t.Fatalf("Retry = queued %t (%v), want it queued", res.GetQueued() != nil, err)
		}
		synctest.Wait()
		if took := a.server.ListSends(); len(took) != 0 {
			t.Fatalf("the phone took %d messages while the photo uploaded, want none", len(took))
		}
		release()
		synctest.Wait()
		took := a.server.ListSends()
		if len(took) != 2 || took[0].Type != "media" || took[1].ID != refused[0].ID {
			t.Errorf("the phone took %d messages, want the photo, then the text under its first id", len(took))
		}
		for key, what := range map[string]string{text: "text", photo: "photo"} {
			if got := a.readRowStatus(key); got != corev1.MessageStatus_MESSAGE_STATUS_SENT {
				t.Errorf("the %s is %s, want it sent", what, got)
			}
		}
	})
}

// retryRefusedOnce checks that the send key names, which WhatsApp just refused temporarily, failed retryable, then
// Retries it and checks that the phone took it once, under the id it was refused under, and that it is sent.
func (a *appSends) retryRefusedOnce(key, what string) {
	if got := a.readRowStatus(key); got != corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE {
		a.t.Fatalf("%s WhatsApp refused is %s, want it failed retryable", what, got)
	}
	refused := a.server.ListRefusedSends()
	if len(refused) != 1 {
		a.t.Fatalf("WhatsApp refused %d messages, want %s", len(refused), what)
	}
	if took := a.server.ListSends(); len(took) != 0 {
		a.t.Fatalf("the phone took %d messages, want none of %s", len(took), what)
	}
	res, err := a.core.Services.Message.Retry(a.t.Context(), &corev1.RetryRequest{MessageKey: key})
	if err != nil || res.GetQueued() == nil {
		a.t.Fatalf("Retry of %s = queued %t (%v), want it queued", what, res.GetQueued() != nil, err)
	}
	synctest.Wait()
	if took := a.server.ListSends(); len(took) != 1 || took[0].ID != refused[0].ID {
		a.t.Errorf("after the Retry the phone took %d messages, want %s once under its first id", len(took), what)
	}
	if got := a.readRowStatus(key); got != corev1.MessageStatus_MESSAGE_STATUS_SENT {
		a.t.Errorf("after the Retry %s is %s, want it sent", what, got)
	}
}

// countStagedFiles is how many files the core's outbox holds staged.
func (a *appSends) countStagedFiles() int {
	files, err := os.ReadDir(filepath.Join(a.dir, "sending"))
	if err != nil {
		a.t.Fatal(err)
	}
	return len(files)
}
