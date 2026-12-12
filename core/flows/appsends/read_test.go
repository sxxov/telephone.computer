package appsends_test

import (
	"fmt"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/canon"
)

// historySettle is long enough for the history download and the backfill queue the chunk starts to finish.
const historySettle = 30 * time.Minute

// contactChat is the chat of the contact whose messages the phone sends in the read cases.
var contactChat = types.NewJID("941852884212266", types.HiddenUserServer)

// A chat the user reads while the app is away reads at once on this phone, and the read goes to WhatsApp once the app
// is back: the person opens the app, leaves it until Background disconnects the account, and opens a chat with two
// unread messages. The unread count clears at once and the phone is told nothing; at the next Foreground the phone
// takes one read, which names both messages, and nothing again after it.
func TestAReadMadeWhileTheAccountIsDisconnectedReachesThePhoneAtTheNextConnection(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, phone.ReadRecordedCase(t, "app-sends"))
		lifecycle, chat := a.core.Services.Lifecycle, a.core.Services.Chat
		if _, err := lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		newestID := a.serveUnreadChat(2)
		time.Sleep(historySettle)
		contact, newest := a.openUnreadChat(2, newestID)
		if got := a.readUnread(contact); got != 2 {
			t.Fatalf("the chat has %d unread messages, want the phone's 2", got)
		}
		a.server.ListReads()

		if _, err := lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if _, err := chat.MarkRead(t.Context(), &corev1.MarkReadRequest{ChatKey: contact, MessageKey: newest.key}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if got := a.readUnread(contact); got != 0 {
			t.Errorf("after the read the chat has %d unread messages, want none at once", got)
		}
		if reads := a.server.ListReads(); len(reads) > 0 {
			t.Fatalf("the phone took %d reads while the account was disconnected, want none", len(reads))
		}

		if _, err := lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		reads := a.server.ListReads()
		if len(reads) != 1 || len(reads[0].IDs) != 2 || !slices.Contains(reads[0].IDs, newest.id) {
			t.Fatalf("after the next Foreground the phone took reads %v, want one for the chat's 2 unread messages", reads)
		}
		if _, err := lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if reads := a.server.ListReads(); len(reads) > 0 {
			t.Errorf("the next Foreground sent %d reads again, want the one read sent once", len(reads))
		}
	})
}

// Two reads of a chat made while the account is disconnected leave one command, the newer's: the phone is told once,
// naming the unread messages, and the chat shows it read up to there.
func TestTheNewestOfTwoReadsMadeWhileTheAccountIsDisconnectedIsTheOneSent(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, phone.ReadRecordedCase(t, "app-sends"))
		lifecycle, chat := a.core.Services.Lifecycle, a.core.Services.Chat
		if _, err := lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		newestID := a.serveUnreadChat(3)
		time.Sleep(historySettle)
		contact, newest := a.openUnreadChat(3, newestID)
		a.server.ListReads()
		if _, err := lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()

		for _, key := range []string{newest.older, newest.key} {
			if _, err := chat.MarkRead(t.Context(), &corev1.MarkReadRequest{ChatKey: contact, MessageKey: key}); err != nil {
				t.Fatal(err)
			}
		}
		synctest.Wait()
		if _, err := lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		reads := a.server.ListReads()
		if len(reads) != 1 || len(reads[0].IDs) != 3 || !slices.Contains(reads[0].IDs, newest.id) {
			t.Fatalf("the phone took reads %v, want one for the chat's 3 unread messages", reads)
		}
		if got := a.readUnread(contact); got != 0 {
			t.Errorf("the chat has %d unread messages, want none", got)
		}
	})
}

// A read made while the account is connected goes to the phone at once, once.
func TestAReadMadeWhileTheAccountIsConnectedReachesThePhoneAtOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startForegroundSends(t)
		newestID := a.serveUnreadChat(2)
		time.Sleep(historySettle)
		contact, newest := a.openUnreadChat(2, newestID)
		a.server.ListReads()
		if _, err := a.core.Services.Chat.MarkRead(t.Context(), &corev1.MarkReadRequest{ChatKey: contact,
			MessageKey: newest.key}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		reads := a.server.ListReads()
		if len(reads) != 1 || len(reads[0].IDs) != 2 || !slices.Contains(reads[0].IDs, newest.id) {
			t.Fatalf("the phone took reads %v, want one for the chat's 2 unread messages", reads)
		}
	})
}

// A read made while the account is disconnected survives the core's death: the process ends before the next
// connection, and the core started again over the same files sends it once at its first Foreground.
func TestAReadMadeBeforeTheCoreDiedIsSentOnceByTheCoreStartedAgain(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, phone.ReadRecordedCase(t, "app-sends"))
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		newestID := a.serveUnreadChat(2)
		time.Sleep(historySettle)
		contact, newest := a.openUnreadChat(2, newestID)
		a.server.ListReads()
		if _, err := a.core.Services.Lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if _, err := a.core.Services.Chat.MarkRead(t.Context(), &corev1.MarkReadRequest{ChatKey: contact,
			MessageKey: newest.key}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if err := a.core.Close(); err != nil {
			t.Fatal(err)
		}
		a.startCore(whatsapp.New())
		synctest.Wait()
		if got := a.readUnread(contact); got != 0 {
			t.Errorf("after the restart the chat has %d unread messages, want the read kept", got)
		}
		if reads := a.server.ListReads(); len(reads) > 0 {
			t.Fatalf("the phone took %d reads before the core's first Foreground, want none", len(reads))
		}
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if reads := a.server.ListReads(); len(reads) != 1 || len(reads[0].IDs) != 2 {
			t.Errorf("after the first Foreground the phone took reads %v, want the one made before the death", reads)
		}
	})
}

// A read made in a core just started, before its account has reported a connection, waits for it as a send does: the
// phone takes none until the first Foreground has connected the account, and then one.
func TestAReadMadeBeforeTheAccountHasConnectedGoesOnceItHas(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a := startAppSends(t, phone.ReadRecordedCase(t, "app-sends"))
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		newestID := a.serveUnreadChat(2)
		time.Sleep(historySettle)
		contact, newest := a.openUnreadChat(2, newestID)
		if _, err := a.core.Services.Lifecycle.Background(t.Context(), &corev1.BackgroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if err := a.core.Close(); err != nil {
			t.Fatal(err)
		}
		a.startCore(whatsapp.New())
		synctest.Wait()
		a.server.ListReads()
		if _, err := a.core.Services.Chat.MarkRead(t.Context(), &corev1.MarkReadRequest{ChatKey: contact,
			MessageKey: newest.key}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if reads := a.server.ListReads(); len(reads) > 0 {
			t.Fatalf("the phone took %d reads before the account connected, want none", len(reads))
		}
		if _, err := a.core.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if reads := a.server.ListReads(); len(reads) != 1 {
			t.Errorf("after the first Foreground the phone took reads %v, want one", reads)
		}
	})
}

// unreadMessage is a message the phone sent the case's contact chat: its id on the network and its timeline key, and
// the key of the one before it.
type unreadMessage struct {
	id         types.MessageID
	key, older string
}

// serveUnreadChat has the account's phone send the history of a chat with a contact, n messages the contact sent a
// minute apart, all unread, and returns the id of the newest. The chunk is downloaded and its chat made by loops with
// waits of their own, so the case sleeps historySettle before openUnreadChat.
func (a *appSends) serveUnreadChat(n int) types.MessageID {
	entries := phone.ReadRecordedCase(a.t, "pairing-history")
	notice, chunk := phone.FindRecentHistory(a.t, entries)
	conv := chunk.Conversations[slices.IndexFunc(chunk.Conversations, func(conv *waHistorySync.Conversation) bool {
		return conv.GetID() == "941852884212266@lid"
	})]
	received := slices.DeleteFunc(slices.Clone(conv.Messages), func(msg *waHistorySync.HistorySyncMsg) bool {
		return msg.GetMessage().GetMessageStubType() != 0 || msg.GetMessage().GetKey().GetFromMe()
	})
	conv = proto.CloneOf(conv)
	conv.ID = proto.String(contactChat.String())
	conv.Messages = make([]*waHistorySync.HistorySyncMsg, n)
	now := time.Now()
	for i := range conv.Messages {
		msg := proto.CloneOf(received[i%len(received)])
		msg.Message.Key.ID = proto.String(fmt.Sprintf("3EB0%016X", i))
		msg.Message.Key.RemoteJID = proto.String(contactChat.String())
		msg.Message.MessageTimestamp = proto.Uint64(uint64(now.Add(-time.Duration(i) * time.Minute).Unix()))
		msg.MsgOrderID = proto.Uint64(uint64(n - i))
		conv.Messages[i] = msg
	}
	conv.UnreadCount = proto.Uint32(uint32(n))
	conv.LastMsgTimestamp = conv.Messages[0].Message.MessageTimestamp
	pushed := &waHistorySync.HistorySync{SyncType: chunk.SyncType, Conversations: []*waHistorySync.Conversation{conv}}
	kept, err := a.server.KeepMediaHistory(pushed, notice.Message.GetProtocolMessage().GetHistorySyncNotification())
	if err != nil {
		a.t.Fatal(err)
	}
	// The case's phone is another account's: this one's phone sends the notification, in its own chat.
	sent := *notice
	sent.Info.Sender, sent.Info.Chat = a.own, a.own
	sent.Info.RecipientAlt = types.NewJID(user, types.DefaultUserServer)
	if err := a.server.ServeHistoryNotification(a.companion, &sent, kept); err != nil {
		a.t.Fatalf("the phone's history: %v", err)
	}
	return conv.Messages[0].Message.GetKey().GetID()
}

// openUnreadChat returns the key of the contact's chat once it holds the n messages serveUnreadChat sent, and the
// newest of them, whose id is newestID.
func (a *appSends) openUnreadChat(n int, newestID types.MessageID) (string, unreadMessage) {
	key := canon.FormatChatKey(a.network, user, string(waid.MakePortalID(contactChat)))
	rows := app.ReadTimeline(a.t, a.core.Services.Chat, key)
	if len(rows) != n {
		a.t.Fatalf("the contact's chat shows %d rows, want the phone's %d", len(rows), n)
	}
	last := len(rows) - 1
	read := unreadMessage{id: newestID, key: rows[last].GetKey()}
	if n > 1 {
		read.older = rows[last-1].GetKey()
	}
	return key, read
}

// readUnread returns the unread count of the chat key names, as the chat list shows it.
func (a *appSends) readUnread(key string) uint32 {
	for _, row := range app.ReadInbox(a.t, a.core.Services.Inbox) {
		if row.GetKey() == key {
			return row.GetUnread()
		}
	}
	a.t.Fatalf("the chat list holds no chat %s", key)
	return 0
}
