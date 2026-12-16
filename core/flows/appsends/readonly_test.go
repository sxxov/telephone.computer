package appsends_test

import (
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay/player"
	"telephone.computer/shared/canon"
)

// other is a contact of the account's, who is in each group the cases make.
const other = "15550000002"

// A chat whose source does not let the account post says so on its row, and a send to it is refused with nothing
// written, staged or sent: an announcement group the account is no admin of, and a group the account has left. The
// row follows the source as it changes: the group made open again takes sends, and one made announcement again does
// not.
func TestAChatTheAccountMayNotPostInIsReadOnlyAndASendToItIsRefused(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	group := types.NewJID("120363000000000001", types.GroupServer)
	self := types.NewJID(user, types.DefaultUserServer)
	contact := types.NewJID(other, types.DefaultUserServer)
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		chat := a.core.Services.Chat
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		key := canon.FormatChatKey(whatsapp.New().Connector.GetName().NetworkID, user, string(waid.MakePortalID(group)))
		may := func(want bool, what string) {
			if got := app.ReadChat(t, chat, key).GetCapabilities().GetSend(); got != want {
				t.Fatalf("%s: the row's send is %t, want %t", what, got, want)
			}
		}
		refused := func(what string) {
			rows := len(app.ReadTimeline(t, chat, key))
			sent, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: key, Text: "hello"})
			if err != nil || sent.GetRefused().GetReason() != corev1.SendRefusal_SEND_REFUSAL_CHAT_READ_ONLY {
				t.Fatalf("%s: Send = %v, %v; want refused as read-only", what, sent, err)
			}
			file := filepath.Join(a.dir, "photo.jpg")
			if err := os.WriteFile(file, []byte("photo"), 0o600); err != nil {
				t.Fatal(err)
			}
			attached, err := chat.SendAttachment(t.Context(), &corev1.SendAttachmentRequest{ChatKey: key,
				Kind: corev1.AttachmentKind_ATTACHMENT_KIND_IMAGE, Path: file, MimeType: "image/jpeg"})
			if err != nil || attached.GetRefused().GetReason() != corev1.SendRefusal_SEND_REFUSAL_CHAT_READ_ONLY {
				t.Fatalf("%s: SendAttachment = %v, %v; want refused as read-only", what, attached, err)
			}
			if _, err := os.Stat(file); err != nil {
				t.Errorf("%s: a refused attachment's file is gone: %v", what, err)
			}
			synctest.Wait()
			if now := len(app.ReadTimeline(t, chat, key)); now != rows {
				t.Errorf("%s: the chat shows %d rows after a refused send, want the %d it showed", what, now, rows)
			}
			if got := a.server.ListSends(); len(got) > 0 {
				t.Errorf("%s: a refused send reached the phone %d times", what, len(got))
			}
		}

		if err := a.server.ServeGroupCreated(a.companion, player.Group{JID: group, Name: "Announcements", Announce: true,
			Participants: []player.GroupParticipant{{JID: contact, Admin: true}, {JID: self}}}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		may(false, "an announcement group the account is no admin of")
		refused("an announcement group the account is no admin of")

		if err := a.server.ServeGroupAnnounce(a.companion, group, false); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		may(true, "the group made open again")
		sent, err := chat.Send(t.Context(), &corev1.SendRequest{ChatKey: key, Text: "hello"})
		if err != nil || sent.GetQueued() == nil {
			t.Fatalf("a send to the group made open again: %v, %v; want queued", sent, err)
		}
		synctest.Wait()
		if got := a.server.ListSends(); len(got) != 1 || got[0].To != group {
			t.Fatalf("the group made open again took %v, want one send to it", got)
		}

		if err := a.server.ServeGroupAnnounce(a.companion, group, true); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		may(false, "the group made announcement again")

		if err := a.server.ServeGroupAnnounce(a.companion, group, false); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		may(true, "the group made open once more")
		if err := a.server.ServeGroupRemoved(a.companion, group, self); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		may(false, "a group the account left")
		refused("a group the account left")

		if got := app.ReadChat(t, chat, a.chat).GetCapabilities().GetSend(); !got {
			t.Error("the account's own chat is read-only, want it to take sends as a direct chat does")
		}
	})
}

// An admin of an announcement group may post in it, as WhatsApp lets them.
func TestAnAdminCanPostInAnAnnouncementGroup(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "app-sends")
	group := types.NewJID("120363000000000002", types.GroupServer)
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, entries)
		chat := a.core.Services.Chat
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if err := a.server.ServeGroupCreated(a.companion, player.Group{JID: group, Name: "Announcements", Announce: true,
			Participants: []player.GroupParticipant{{JID: types.NewJID(user, types.DefaultUserServer), Admin: true},
				{JID: types.NewJID(other, types.DefaultUserServer)}}}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		key := canon.FormatChatKey(whatsapp.New().Connector.GetName().NetworkID, user, string(waid.MakePortalID(group)))
		if got := app.ReadChat(t, chat, key).GetCapabilities().GetSend(); !got {
			t.Error("an admin's row in an announcement group is read-only, want it to take sends")
		}
	})
}
