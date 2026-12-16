package appsends_test

import (
	"strconv"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay/player"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

func TestSendAnswersWhileWhatsAppIsHoldingItsAcknowledgement(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		a.server.HoldNextSend()
		answered := make(chan *corev1.SendResponse, 1)
		go func() {
			res, err := a.core.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: sink.Sentinel})
			if err != nil {
				t.Error(err)
			}
			answered <- res
		}()
		synctest.Wait()
		defer a.server.AnswerSend(time.Now())
		select {
		case response := <-answered:
			if response.GetQueued() == nil ||
				a.readRowStatus(response.GetQueued().GetKey()) != corev1.MessageStatus_MESSAGE_STATUS_PENDING {
				t.Error("Send did not return a pending row")
			}
		default:
			t.Error("the RPC still waits for WhatsApp's acknowledgement")
		}
		if sends := a.server.ListSends(); len(sends) != 1 {
			t.Errorf("the fake holds %d sends, want one awaiting acknowledgement", len(sends))
		}
	})
}

func TestATextReachesWhatsAppWhileAnotherChatUploadsAPhoto(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		group := types.NewJID("120363000000000002", types.GroupServer)
		if err := a.server.ServeGroupCreated(a.companion, player.Group{JID: group, Name: "Family",
			Participants: []player.GroupParticipant{{JID: types.NewJID(user, types.DefaultUserServer), Admin: true},
				{JID: types.NewJID(other, types.DefaultUserServer)}}}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		second := canon.FormatChatKey(whatsapp.New().Connector.GetName().NetworkID, user, string(waid.MakePortalID(group)))
		sendHeldPhoto(t, a)
		go func() {
			if res, err := a.core.Services.Chat.Send(t.Context(), &corev1.SendRequest{
				ChatKey: second, Text: sink.Sentinel,
			}); err != nil || res.GetQueued() == nil {
				t.Errorf("Send did not queue the second chat's text: %v", err)
			}
		}()
		synctest.Wait()
		if sends := a.server.ListSends(); len(sends) != 1 || sends[0].To != group || sends[0].Type != "text" {
			t.Errorf("the fake saw %d sends before the photo upload was released, want the second chat's text", len(sends))
		}
	})
}

func TestConcurrentSendsReachWhatsAppInTheOrderTheRowsWereClaimed(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		start := make(chan struct{})
		bodies := [2]string{sink.Sentinel, sink.Sentinel + " second"}
		var rows [2]int64
		var taps sync.WaitGroup
		for i, body := range bodies {
			taps.Go(func() {
				<-start
				res, err := a.core.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: body})
				if err != nil || res.GetQueued() == nil {
					t.Errorf("Send did not queue tap %d: %v", i, err)
					return
				}
				rows[i], err = strconv.ParseInt(res.GetQueued().GetKey(), 10, 64)
				if err != nil {
					t.Error(err)
				}
			})
		}
		close(start)
		taps.Wait()
		synctest.Wait()
		got := a.server.ListSends()
		if len(got) != 2 {
			t.Fatalf("the fake took %d sends, want both", len(got))
		}
		if rows[1] < rows[0] {
			bodies[0], bodies[1] = bodies[1], bodies[0]
		}
		for i, send := range got {
			if send.Message.GetConversation()+send.Message.GetExtendedTextMessage().GetText() != bodies[i] {
				t.Errorf("send %d did not match the row in that position", i)
			}
		}
	})
}

// Run these tests serially because the WhatsApp connector initializes process-wide device properties and logging.
func startForegroundSends(t *testing.T) *appSends {
	a := startAppSends(t, phone.ReadRecordedCase(t, "app-sends"))
	if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	return a
}
