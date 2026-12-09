package appsends_test

import (
	"strings"
	"testing"
	"testing/synctest"

	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
)

// A chat's row says what its source allows in it, as the network's connector states it, and a send the chat's source
// does not allow is refused with nothing written: the row's limit on a text is the send's too.
func TestAChatsRowSaysWhatItsSourceAllowsAndASendBeyondItIsRefused(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		chat := a.core.Services.Chat
		wantCaps := &corev1.ChatCapabilities{Send: true, Reply: true, Edit: true, DeleteForEveryone: true,
			React: true, Attach: true, Voice: true, MaxTextLength: 65536}
		if got := app.ReadChat(t, chat, a.chat).GetCapabilities(); !proto.Equal(got, wantCaps) {
			t.Errorf("the chat's capabilities are %v, want %v", got, wantCaps)
		}
		rows := len(app.ReadTimeline(t, chat, a.chat))
		tooLong := strings.Repeat("x", int(wantCaps.MaxTextLength)+1)
		got, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: a.chat, Text: tooLong})
		if err != nil || got.GetRefused().GetReason() != corev1.SendRefusal_SEND_REFUSAL_TOO_LONG {
			t.Errorf("Send = %v, %v; want refused as too long", got, err)
		}
		synctest.Wait()
		if now := len(app.ReadTimeline(t, chat, a.chat)); now != rows {
			t.Errorf("the chat shows %d rows after a refused send, want the %d it showed", now, rows)
		}
		if sent := a.server.ListSends(); len(sent) > 0 {
			t.Errorf("a refused send reached the phone %d times", len(sent))
		}
	})
}
