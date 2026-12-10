package linking_test

import (
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

// Unlinking an account leaves nothing of it in core.sqlite or its WAL, and the phone's Linked devices no longer list
// this device. Before the unlink the account's own name, which its phone's first message carries, is in core.sqlite
// itself, checkpointed there as the core closed and started again; and the text of its second message is in the WAL.
// The core stays open through the unlink and the scan, as an app keeps it.
func TestUnlinkErasesTheAccountAndThePhoneForgetsTheDevice(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhoneWithLID(user, types.JID{User: self.User, Device: 1, Server: types.HiddenUserServer})
		data := t.TempDir()
		c := launch.StartCore(t, whatsapp.New(), server, data)
		done := app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
		synctest.Wait()
		named := makePhoneMessage("named", "a message that names its sender", sink.Sentinel)
		if err := server.ServePhoneMessage(handset.FindCompanion(), named); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if err := c.Close(); err != nil {
			t.Fatal(err)
		}
		c = launch.StartCore(t, whatsapp.New(), server, data)
		defer func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		}()
		if _, err := c.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait() // the account connects again
		texted := makePhoneMessage("texted", sink.Sentinel, "")
		if err := server.ServePhoneMessage(handset.FindCompanion(), texted); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		files := []string{filepath.Join(data, "core.sqlite"), filepath.Join(data, "core.sqlite-wal")}
		for _, file := range files {
			if _, held, err := sink.FindSentinelInFile(file); err != nil || !held {
				t.Fatalf("%s holds none of the marker before the unlink (%v)", filepath.Base(file), err)
			}
		}
		if listed := server.ListCompanions(); len(listed) != 1 {
			t.Fatalf("the phone lists %v before the unlink; want the core's device", listed)
		}
		account := done.GetKind().GetComplete().GetAccountKey()
		if _, err := c.Services.Account.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: account}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		for _, file := range files {
			if form, held, err := sink.FindSentinelInFile(file); err != nil || held {
				t.Errorf("%s after the unlink holds the marker: %t (%s), error: %v", filepath.Base(file), held, form, err)
			}
		}
		if listed := server.ListCompanions(); len(listed) != 0 {
			t.Errorf("the phone lists %v after the unlink; want none", listed)
		}
	})
}

func TestUnlinkKeepsTheOtherAccountsCopyOfASharedGroup(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		const other = "15550000002"
		server := phone.New(t)
		network := whatsapp.New()
		c := launch.StartCore(t, network, server, t.TempDir())
		t.Cleanup(func() {
			synctest.Wait()
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})

		group := phone.Group{JID: types.NewJID("120363000000000001", types.GroupServer), Name: "A shared group",
			Participants: []phone.GroupParticipant{
				{JID: types.NewJID(user, types.DefaultUserServer), Admin: true},
				{JID: types.NewJID(other, types.DefaultUserServer)},
			}}
		var accounts, chats [2]string
		for i, number := range []string{user, other} {
			handset := server.AddPhone(number)
			done := app.LinkByCode(t, c.Services.Account, "Pairing code", number, handset.EnterPairingCode)
			accounts[i] = done.GetKind().GetComplete().GetAccountKey()
			synctest.Wait()
			if err := server.ServeGroupCreated(handset.FindCompanion(), group); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
			key := canon.FormatChatKey(network.Connector.GetName().NetworkID, number, string(waid.MakePortalID(group.JID)))
			chats[i] = key
			sent, err := c.Services.Chat.Send(t.Context(), &corev1.SendRequest{ChatKey: key, Text: sink.Sentinel})
			if err != nil || sent.GetQueued() == nil {
				t.Fatalf("account %d could not send to the group: %v, %v", i, sent, err)
			}
			synctest.Wait()
		}

		before := app.ReadTimeline(t, c.Services.Chat, chats[1])
		if len(before) != 1 || before[0].GetText() != sink.Sentinel {
			t.Fatal("the second account's group must contain its message before unlink")
		}
		if _, err := c.Services.Account.Unlink(t.Context(), &corev1.UnlinkRequest{AccountKey: accounts[0]}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()

		inbox := app.ReadInbox(t, c.Services.Inbox)
		if len(inbox) != 1 || inbox[0].GetKey() != chats[1] || inbox[0].GetAccountKey() != accounts[1] {
			t.Fatal("after unlink, the inbox must contain only the second account's copy of the group")
		}
		after := app.ReadTimeline(t, c.Services.Chat, chats[1])
		if len(after) != 1 || !proto.Equal(after[0], before[0]) {
			t.Fatal("unlink changed the second account's message")
		}
	})
}

// self is the LID of the account the phone links, which its own messages come from.
var self = types.JID{User: user + "0", Server: types.HiddenUserServer}

// makePhoneMessage is a text the account's phone sent to a contact: its id, its text, and the account's own name as
// WhatsApp's server notes it ("" for none).
func makePhoneMessage(id, text, name string) *events.Message {
	contact := types.JID{User: "15550000002", Server: types.DefaultUserServer}
	return &events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: contact, Sender: self, IsFromMe: true},
			ID: id, Timestamp: time.Now(), Type: "text", PushName: name},
		RawMessage: &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{DestinationJID: new(contact.String()),
			Message: &waE2E.Message{Conversation: new(text)}}},
	}
}
