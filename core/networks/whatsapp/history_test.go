package whatsapp

import (
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp/config"
	"telephone.computer/core/replay"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

// The pairing-history case's chats the history replay varies: one whose history is long; the account's own chat,
// which the phone pins; and one whose recorded messages are only the encryption notice, which mautrix-whatsapp
// skips, so the replay gives it messages, and the phone archives it. The phone pins and archives as WhatsApp's app
// state, which mautrix-whatsapp reads a chat's pin and archive from (applyChatSettings), not the history chunk.
var (
	longChat     = types.NewJID("941852884212266", types.HiddenUserServer)
	pinnedChat   = types.NewJID("43392568433364", types.HiddenUserServer)
	archivedChat = types.NewJID("28641987568312", types.HiddenUserServer)
)

const (
	// sent is how many messages of the long chat the phone sends at pairing: more than the first screen's worth
	// (bridge.InitialBackfill) and several of the backfill queue's batches (config.QueueBatchSize).
	sent = 420
	// older is how many older messages of the long chat the phone keeps, which only on-demand requests bring: one
	// request's worth, as mautrix-whatsapp asks for, so the chat's start comes with the first answer.
	older = 50
	// settle is long enough for every loop the replay waits on: the history download's retry a minute on, the
	// connector's dispatch wait, a minute, and the backfill queue's batches, 20 s apart.
	settle = 30 * time.Minute
	// queueTurn bounds how long a chat's backfill waits for the backfill queue to take it: the queue's loop takes it on
	// its next pass, which bridgev2 waits at most its batch delay and its longest backoff for when it finds no task.
	queueTurn = config.QueueBatchDelay*time.Second + bridgev2.BackfillQueueMaxEmptyBackoff
)

// mautrix-whatsapp, under bridgev2 and the core's Matrix side, links the pairing-history case's account by pairing
// code. Its phone shares its app state's key, pins one chat and archives another, each as the chat-state case's
// mutation of that kind, then sends the pairing-history case's recent history chunk, varied in the test: the long chat
// holds sent messages made from its recorded ones, and more remain on the phone. The fake's media host fails the
// chunk's first fetch, as a blob a fetch misses, and the connector fetches it again.
//
//   - No history cap: every message the phone sent reaches the core, the long chat's sent among them, through the
//     first screen's worth and then the backfill queue, with no cap on its batches.
//   - Pins and archives kept: the chats the phone pinned and archived are pinned and archived in the core, and stay
//     so through the backfill and the full sync after it.
//   - Full sync per chat, and lost chunks re-requested: the queue never asks the phone for more on its own. The long
//     chat's own backfill (bridgev2's ManualBackfill, as a full-sync command sends) asks the phone for the 50
//     messages before its oldest. The phone's answer is lost. Another backfill within the hour sends nothing, since
//     the request may still be answered; one after it asks again, and the phone's answer brings the chat's start.
//     A backfill after that asks for nothing.
func TestTheHistoryReplayKeepsAllThePhoneSentAndAChatsBackfillFetchesTheRest(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	pin, archive := makeChatState(t, pinnedChat, archivedChat)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		for _, mutation := range []*events.AppState{pin, archive} {
			if err := h.server.ServeAppState(h.client.Client.Store.GetJID(), mutation); err != nil {
				t.Fatal(err)
			}
			synctest.Wait()
		}
		pushed := rewriteChunk(chunk)
		long := pushed.Conversations[slices.IndexFunc(pushed.Conversations, matchChat(longChat))]
		kept := h.push(pushed, notice.Message.GetProtocolMessage().GetHistorySyncNotification(), 1)
		time.Sleep(settle)
		if fetches := h.server.CountMediaFetches(kept.GetDirectPath()); fetches != 2 {
			t.Errorf("the connector fetched the chunk %d times; want twice, the failed fetch and its retry", fetches)
		}

		for _, conv := range pushed.Conversations {
			jid, err := types.ParseJID(conv.GetID())
			if err != nil {
				t.Fatal(err)
			}
			if len(listHistoryIDs(conv.GetMessages())) == 0 {
				continue // mautrix-whatsapp makes no chat of one with only notices
			}
			if got, want := h.listMessageIDs(jid), listHistoryIDs(conv.GetMessages()); !slices.Equal(got, want) {
				t.Errorf("the core holds %d messages of %s; want the %d the phone sent", len(got), jid, len(want))
			}
		}
		h.checkTagged("after the backfill queue")
		if sends := h.server.ListSends(); len(sends) > 0 {
			t.Fatalf("the backfill queue sent %d messages; want none, as it never asks the phone for more", len(sends))
		}

		portal := h.findPortal(longChat)
		// backfill is what the connector sent once the queue has had its turn at one backfill of the long chat.
		backfill := func() []phone.Send {
			h.backfill(portal)
			time.Sleep(queueTurn)
			return h.server.ListSends()
		}
		first := h.findRequest(long, backfill())
		if sends := backfill(); len(sends) > 0 {
			t.Errorf("a backfill within the hour sent %d messages; want none, since the request may be answered", len(sends))
		}
		time.Sleep(time.Hour)
		again := h.findRequest(long, backfill())
		if again == first {
			t.Errorf("the second request reused the first's id %q", first)
		}
		start := makeStartAnswer(long, again)
		h.push(start.chunk, start.notice, 0)
		time.Sleep(settle)
		if got, want := h.listMessageIDs(longChat), append(listHistoryIDs(start.chunk.Conversations[0].GetMessages()),
			listHistoryIDs(long.GetMessages())...); !slices.Equal(got, want) {
			t.Errorf("after the full sync the core holds %d messages of the long chat; want %d, to its start",
				len(got), len(want))
		}
		h.checkTagged("after the full sync")
		if sends := backfill(); len(sends) > 0 {
			t.Errorf("a backfill at the chat's start sent %d messages; want none", len(sends))
		}
	})
}

func TestAnOldWhatsAppChatKeepsItsUnreadCountAtPairing(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		const unread = 2
		conv := h.pushReceived(chunk, unread, unread, time.Now().AddDate(0, -2, 0))
		time.Sleep(settle)

		if got, want := h.listMessageIDs(longChat), listHistoryIDs(conv.GetMessages()); !slices.Equal(got, want) {
			t.Fatalf("the core holds %d messages of the old chat; want the %d the phone sent", len(got), len(want))
		}
		if row, _ := h.loadChat(longChat); row.Unread != unread {
			t.Errorf("the old chat has %d unread messages; want %d", row.Unread, unread)
		}
	})
}

// The pairing-history case's account links, and its phone sends the long chat with held messages it received, a minute
// apart and the newest an hour old, the newest unread of them unread, as its unread count says. Then the user reads the
// chat here up to its newest message, through the outbox, as the app does when it opens the chat. The connector sends
// the phone a read for each message the user had not read, so the sender sees every one of them blue, not only the
// last few seconds' (mautrix-whatsapp reads from bridgev2's read position, the login's user_portal.last_read):
//
//   - none unread: no read, since the phone already sent its reads;
//   - five unread after three read: a read for the five;
//   - the same, read on the primary up to the third unread first (its own read-self receipt): a read for the last two;
//   - more unread than the first screen's worth: a read for each message of that screen. The read position is just
//     before the screen, since the messages the backfill queue brings later are older than it.
func TestAFirstReadHereReadsEveryMessageTheUserHadNotRead(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	for _, tc := range []struct {
		name                      string
		held, unread, readOnPhone int
		want                      int
	}{
		{name: "none unread", held: 3, unread: 0, want: 0},
		{name: "five unread", held: 8, unread: 5, want: 5},
		{name: "five unread, three read on the primary", held: 8, unread: 5, readOnPhone: 3, want: 2},
		{name: "more unread than the first screen", held: bridge.InitialBackfill + 10, unread: bridge.InitialBackfill + 10,
			want: bridge.InitialBackfill},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				h := linkHistory(t, notice)
				conv := h.pushReceived(chunk, tc.held, tc.unread, time.Now().Add(-time.Hour))
				time.Sleep(settle)
				if tc.readOnPhone > 0 {
					h.readOnPhone(conv.Messages[tc.unread-tc.readOnPhone])
				}
				h.server.ListReads()

				h.readNewestHere(longChat)
				var got []string
				for _, read := range h.server.ListReads() {
					got = append(got, read.IDs...)
				}
				slices.Sort(got)
				want := listHistoryIDs(conv.Messages[:tc.want])
				slices.Sort(want)
				if !slices.Equal(got, want) {
					t.Errorf("the connector sent reads for %d messages, %v; want the newest %d, %v", len(got), got,
						tc.want, want)
				}
			})
		})
	}
}

// The pairing-history case's account links, and its phone sends the long chat with three messages it received. The
// user deletes the middle one for themselves on the phone, which WhatsApp tells the companion as an app-state mutation.
// The message leaves no row here, as it leaves no trace in WhatsApp: "This message was deleted" is a delete for
// everyone's.
func TestADeleteForMeOnThePhoneLeavesNoTraceOfTheMessage(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		conv := h.pushReceived(chunk, 3, 0, time.Now().Add(-time.Hour))
		time.Sleep(settle)
		held := listHistoryIDs(conv.GetMessages())
		if got := h.listMessageIDs(longChat); !slices.Equal(got, held) {
			t.Fatalf("before the delete the core holds %v; want the phone's %v", got, held)
		}

		deleted := held[1]
		err := h.server.ServeAppState(h.client.Client.Store.GetJID(), &events.AppState{
			Index: []string{appstate.IndexDeleteMessageForMe, longChat.String(), deleted, "0", "0"},
			SyncActionValue: &waSyncAction.SyncActionValue{Timestamp: proto.Int64(time.Now().UnixMilli()),
				DeleteMessageForMeAction: &waSyncAction.DeleteMessageForMeAction{DeleteMedia: proto.Bool(false)}},
		})
		if err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		want := []string{held[0], held[2]}
		if got := h.listMessageIDs(longChat); !slices.Equal(got, want) {
			t.Errorf("after a delete for me of %s the core holds %v; want %v, no row of it", deleted, got, want)
		}
		if errs := h.started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
	})
}

// The pairing-history case's account links, its phone sends the long chat's history, and then the user sends a text
// in the chat from the phone with a 1 s disappearing timer. The text shows here, and once its timer runs out it leaves
// no row, as it leaves no trace in WhatsApp; the history stays.
func TestADisappearingMessageLeavesNoTraceOnceItsTimerRunsOut(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		conv := h.pushReceived(chunk, 3, 0, time.Now().Add(-time.Hour))
		time.Sleep(settle)
		held := listHistoryIDs(conv.GetMessages())

		const id = "3EB0DD0000000000"
		h.sendFromPhone(longChat, id, "", &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{
			Text: proto.String(sink.Sentinel), ContextInfo: &waE2E.ContextInfo{Expiration: proto.Uint32(1)}}})
		if got, want := h.listMessageIDs(longChat), append(slices.Clone(held), id); !slices.Equal(got, want) {
			t.Fatalf("once the text arrives the core holds %v; want %v", got, want)
		}

		time.Sleep(2 * time.Second)
		synctest.Wait()
		if got := h.listMessageIDs(longChat); !slices.Equal(got, held) {
			t.Errorf("once the text's timer ran out the core holds %v; want %v, no row of it", got, held)
		}
		if errs := h.started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
	})
}

// The pairing-history case's account links, its phone sends the long chat's history, and then the user sends a text in
// the chat from the phone and deletes it for everyone. Its row stays, a tombstone with no text, which the timeline draws
// as "This message was deleted", as WhatsApp does.
func TestADeleteForEveryoneOnThePhoneLeavesItsTombstone(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		h.pushReceived(chunk, 3, 0, time.Now().Add(-time.Hour))
		time.Sleep(settle)

		const id = "3EB0DE0000000000"
		h.sendFromPhone(longChat, id, "", &waE2E.Message{Conversation: proto.String(sink.Sentinel)})
		h.sendFromPhone(longChat, "3EB0DE0000000001", types.EditAttributeSenderRevoke,
			h.client.Client.BuildRevoke(longChat, types.EmptyJID, id))
		_, parts := h.loadChat(longChat)
		i := slices.IndexFunc(parts, func(part coredb.Message) bool { return strings.HasSuffix(part.SourceID.String, id) })
		switch {
		case i < 0:
			t.Error("the core holds no row of the text deleted for everyone; want its tombstone")
		case !parts[i].Deleted || parts[i].Text != "":
			t.Errorf("the text deleted for everyone is deleted %v, with %d bytes of text; want a tombstone with none",
				parts[i].Deleted, len(parts[i].Text))
		}
		if errs := h.started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
	})
}

// The pairing-history case's account links, and its phone sends the long chat with two of its three messages unread.
// The user marks the chat unread on the phone: WhatsApp keeps its unread messages and their ticks and adds the unread
// dot, so the chat here does the same. Then the user marks it read on the phone, which reads the chat here and takes
// the dot away.
func TestAChatMarkedUnreadOnThePhoneIsUnreadHereUntilItIsMarkedRead(t *testing.T) {
	t.Parallel()
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		const unread = 2
		h.pushReceived(chunk, 3, unread, time.Now().Add(-time.Hour))
		time.Sleep(settle)
		before, beforeParts := h.loadChat(longChat)
		if before.Unread != unread || before.MarkedUnread {
			t.Fatalf("before the mark the chat has %d unread, marked unread %v; want %d, not marked",
				before.Unread, before.MarkedUnread, unread)
		}

		h.markOnPhone(longChat, false)
		row, parts := h.loadChat(longChat)
		if !row.MarkedUnread || row.Unread != unread {
			t.Errorf("after a mark unread on the phone the chat has %d unread, marked unread %v; want %d, marked",
				row.Unread, row.MarkedUnread, unread)
		}
		if len(parts) != len(beforeParts) {
			t.Fatalf("after a mark unread on the phone the chat holds %d messages; want the %d it held",
				len(parts), len(beforeParts))
		}
		for i := range parts {
			if parts[i].Status != beforeParts[i].Status {
				t.Errorf("after a mark unread on the phone message %d is %v; want it as it was, %v",
					i, parts[i].Status, beforeParts[i].Status)
			}
		}

		h.markOnPhone(longChat, true)
		if row, _ := h.loadChat(longChat); row.MarkedUnread || row.Unread != 0 {
			t.Errorf("after a mark read on the phone the chat has %d unread, marked unread %v; want none, not marked",
				row.Unread, row.MarkedUnread)
		}
		if errs := h.started.logged.String(); errs != "" {
			t.Errorf("bridgev2 or the connector logged errors: %s", errs)
		}
	})
}

// markOnPhone has the account's phone mark chat read or unread, which WhatsApp tells the companion as an app-state
// mutation, and waits for the core to write it.
func (h *linkedHistory) markOnPhone(chat types.JID, read bool) {
	err := h.server.ServeAppState(h.client.Client.Store.GetJID(), &events.AppState{
		Index: []string{appstate.IndexMarkChatAsRead, chat.String()},
		SyncActionValue: &waSyncAction.SyncActionValue{Timestamp: proto.Int64(time.Now().UnixMilli()),
			MarkChatAsReadAction: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(read)}},
	})
	if err != nil {
		h.t.Fatal(err)
	}
	synctest.Wait()
}

// sendFromPhone has the account's phone send msg in chat with id, as the user, in the device-sent envelope WhatsApp
// gives a companion what its primary sent; edit is the stanza's edit attribute, such as a revoke's.
func (h *linkedHistory) sendFromPhone(chat types.JID, id types.MessageID, edit types.EditAttribute, msg *waE2E.Message) {
	account := types.JID{User: h.notice.Info.Sender.User, Server: h.notice.Info.Sender.Server}
	err := h.server.ServePhoneMessage(h.client.Client.Store.GetJID(), &events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: account, IsFromMe: true},
			ID: id, Timestamp: time.Now(), Type: "text", Edit: edit},
		RawMessage: &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{
			DestinationJID: proto.String(chat.String()), Message: msg}},
	})
	if err != nil {
		h.t.Fatal(err)
	}
	synctest.Wait()
}

// readOnPhone has the account's phone read its chat up to msg, which the chat received, with its read receipts off, as
// the companion hears it: a read-self receipt from the phone, whose recipient is the chat.
func (h *linkedHistory) readOnPhone(msg *waHistorySync.HistorySyncMsg) {
	account := h.notice.Info.Sender
	chat, err := types.ParseJID(msg.GetMessage().GetKey().GetRemoteJID())
	if err != nil {
		h.t.Fatal(err)
	}
	err = h.server.ServeReceipt(h.client.Client.Store.GetJID(), &events.Receipt{
		MessageSource: types.MessageSource{Chat: chat, Sender: types.JID{User: account.User, Server: account.Server},
			IsFromMe: true},
		MessageIDs: []types.MessageID{msg.GetMessage().GetKey().GetID()}, Timestamp: time.Now(),
		Type: types.ReceiptTypeReadSelf, MessageSender: chat})
	if err != nil {
		h.t.Fatal(err)
	}
	synctest.Wait()
}

// readNewestHere has the user read chat in this app up to its newest message, as the app does when it opens the chat,
// and waits for bridgev2 to hand the read to the connector.
func (h *linkedHistory) readNewestHere(chat types.JID) {
	row, parts := h.loadChat(chat)
	if len(parts) == 0 {
		h.t.Fatalf("the core holds no message of %s", chat)
	}
	newest := parts[len(parts)-1]
	err := h.started.matrix.ReadViaOutbox(h.t.Context(), row.ID, newest.SourceID.String, newest.Part, time.Now())
	if err != nil {
		h.t.Fatal(err)
	}
	synctest.Wait()
}

// The pairing-history case's account links, and its phone sends the case's recent history chunk, whose blob the media
// host no longer keeps (410), as WhatsApp answers for a blob it has expired. The connector asks the phone to upload
// the chunk again, as WhatsApp Web does (WAWebSendHistSyncServerErrorReceiptJob): one server-error receipt to the
// account, a peer's, for the notification's message, sealed under the chunk's media key. The phone uploads the chunk
// again and sends a notification of it that names the first one's message as its original, and every message of the
// chunk reaches the core.
func TestAPairingChunkWhoseBlobIsGoneComesBackOnRequest(t *testing.T) {
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		first, id := h.lose(chunk)
		time.Sleep(settle)
		h.checkAskedOnce(id)
		if fetches := h.server.CountMediaFetches(first.GetDirectPath()); fetches != 1 {
			t.Errorf("the connector fetched the gone chunk %d times; want once", fetches)
		}
		again := proto.CloneOf(notice.Message.GetProtocolMessage().GetHistorySyncNotification())
		again.OriginalMessageID = proto.String(id)
		h.serve(h.keep(chunk, again))
		time.Sleep(settle)

		held := 0
		for _, conv := range chunk.Conversations {
			jid, err := types.ParseJID(conv.GetID())
			if err != nil {
				t.Fatal(err)
			}
			want := listHistoryIDs(conv.GetMessages())
			if len(want) == 0 {
				continue // mautrix-whatsapp makes no chat of one with only notices
			}
			held++
			if got := h.listMessageIDs(jid); !slices.Equal(got, want) {
				t.Errorf("the core holds %d messages of %s; want the %d the phone sent again", len(got), jid,
					len(want))
			}
		}
		if held == 0 {
			t.Fatal("the case's chunk holds no chat with messages")
		}
		if retries := h.server.ListReceiptRetries(); len(retries) > 0 {
			t.Errorf("the connector sent %d more re-upload requests; want none once the chunk came", len(retries))
		}
	})
}

// The phone uploads the gone chunk again, and the media host no longer keeps that blob either. The connector does
// not ask for the chunk a second time, so a phone that keeps failing is not asked over and over (C130): whether its
// new notification names the first one's message as its original, as WhatsApp Web expects, or names none.
func TestAChunkWhoseBlobIsGoneIsAskedForOnce(t *testing.T) {
	t.Run("naming its original", func(t *testing.T) { runAskedOnce(t, true) })
	t.Run("naming none", func(t *testing.T) { runAskedOnce(t, false) })
}

func runAskedOnce(t *testing.T, naming bool) {
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		_, id := h.lose(chunk)
		time.Sleep(settle)
		h.checkAskedOnce(id)
		again := proto.CloneOf(notice.Message.GetProtocolMessage().GetHistorySyncNotification())
		if naming {
			again.OriginalMessageID = proto.String(id)
		}
		kept := h.keep(chunk, again)
		h.server.ExpireMedia(kept.GetDirectPath())
		h.serve(kept)
		time.Sleep(settle)
		if fetches := h.server.CountMediaFetches(kept.GetDirectPath()); fetches != 1 {
			t.Errorf("the connector fetched the second gone chunk %d times; want once", fetches)
		}
		if retries := h.server.ListReceiptRetries(); len(retries) > 0 {
			t.Errorf("the connector sent %d more re-upload requests; want none for a chunk it asked for", len(retries))
		}
	})
}

// lose has the phone send chunk, the case's recent history, whose blob the media host no longer keeps. It returns the
// notification sent and its message's id.
func (h *linkedHistory) lose(chunk *waHistorySync.HistorySync) (*waE2E.HistorySyncNotification, types.MessageID) {
	kept := h.keep(chunk, h.notice.Message.GetProtocolMessage().GetHistorySyncNotification())
	h.server.ExpireMedia(kept.GetDirectPath())
	return kept, h.serve(kept)
}

// checkAskedOnce checks the connector asked the phone, once, to upload the chunk the message id named again.
func (h *linkedHistory) checkAskedOnce(id types.MessageID) {
	own := h.client.Client.Store.GetJID().ToNonAD()
	want := []phone.ReceiptRetry{{ID: id, To: own, Category: "peer", StanzaID: id}}
	if got := h.server.ListReceiptRetries(); !slices.Equal(got, want) {
		h.t.Fatalf("the connector sent re-upload requests %+v; want %+v, one for the gone chunk", got, want)
	}
}

// findRecentHistory returns the case's recent history notification, the phone's message, and the chunk the tap fetched
// for it.
func findRecentHistory(t *testing.T, entries []replay.RecordingEntry) (*events.Message, *waHistorySync.HistorySync) {
	var notice *events.Message
	for _, entry := range entries {
		switch line := entry.Decoded.(type) {
		case *events.Message:
			if line.Message.GetProtocolMessage().GetHistorySyncNotification().GetSyncType() ==
				waE2E.HistorySyncType_RECENT {
				notice = line
			}
		case *events.HistorySync:
			if notice != nil && line.Data.GetSyncType() == waHistorySync.HistorySync_RECENT {
				return notice, line.Data
			}
		}
	}
	t.Fatal("the case holds no recent history chunk after its notification")
	return nil, nil
}

// rewriteChunk returns chunk with the long chat's recorded messages made into sent, each older than the one before, and
// more of its messages left on the phone; and the archived chat given three of them.
func rewriteChunk(chunk *waHistorySync.HistorySync) *waHistorySync.HistorySync {
	pushed := proto.CloneOf(chunk)
	recorded := pushed.Conversations[slices.IndexFunc(pushed.Conversations, matchChat(longChat))].GetMessages()
	for _, conv := range pushed.Conversations {
		switch {
		case matchChat(longChat)(conv):
			conv.Messages = makeMessages(recorded, sent, 0)
			conv.EndOfHistoryTransferType = waHistorySync.Conversation_COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY.Enum()
		case matchChat(archivedChat)(conv):
			conv.Messages = makeMessages(recorded, 3, 0)
			for _, msg := range conv.Messages {
				msg.Message.Key.RemoteJID = conv.ID
			}
		}
	}
	return pushed
}

// makeMessages returns n messages, newest first as a chunk holds them, made from the recorded ones that are messages,
// not notices, in turn, the first from before skip messages: each with an id of its own and a minute older than the one
// before.
func makeMessages(recorded []*waHistorySync.HistorySyncMsg, n, skip int) []*waHistorySync.HistorySyncMsg {
	newest := recorded[0].GetMessage().GetMessageTimestamp()
	recorded = slices.DeleteFunc(slices.Clone(recorded), isNotice)
	messages := make([]*waHistorySync.HistorySyncMsg, n)
	for i := range messages {
		at := skip + i
		msg := proto.CloneOf(recorded[at%len(recorded)])
		msg.Message.Key.ID = proto.String(fmt.Sprintf("3EB0%016X", at))
		msg.Message.MessageTimestamp = proto.Uint64(newest - uint64(at*60))
		msg.MsgOrderID = proto.Uint64(uint64(at))
		messages[i] = msg
	}
	return messages
}

// makeChatState returns the chat-state case's first pin and first archive, the phone's app state mutations, made to pin
// pinned and archive archived. An archive names the chat's latest messages, which the replay's chat does not have, so
// it names none.
func makeChatState(t *testing.T, pinned, archived types.JID) (pin, archive *events.AppState) {
	for _, entry := range phone.ReadRecordedCase(t, "chat-state") {
		line, ok := entry.Decoded.(*events.AppState)
		switch {
		case !ok:
		case pin == nil && line.Index[0] == appstate.IndexPin && line.GetPinAction().GetPinned():
			pin = &events.AppState{Index: []string{line.Index[0], pinned.String()},
				SyncActionValue: proto.CloneOf(line.SyncActionValue)}
		case archive == nil && line.Index[0] == appstate.IndexArchive:
			archive = &events.AppState{Index: []string{line.Index[0], archived.String()},
				SyncActionValue: proto.CloneOf(line.SyncActionValue)}
			archive.ArchiveChatAction.Archived, archive.ArchiveChatAction.MessageRange = proto.Bool(true), nil
		}
	}
	if pin == nil || archive == nil {
		t.Fatal("the chat-state case holds no pin or no archive")
	}
	return pin, archive
}

// onDemand is the phone's answer to an on-demand history request: its notification, and the chunk it names.
type onDemand struct {
	notice *waE2E.HistorySyncNotification
	chunk  *waHistorySync.HistorySync
}

// makeStartAnswer returns the phone's answer to the on-demand request id for long's messages before its oldest: the
// older messages it keeps, which reach the chat's start.
func makeStartAnswer(long *waHistorySync.Conversation, id string) onDemand {
	conv := &waHistorySync.Conversation{ID: long.ID, Messages: makeMessages(long.GetMessages(), older, sent),
		EndOfHistoryTransferType: waHistorySync.Conversation_COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY.Enum()}
	return onDemand{
		notice: &waE2E.HistorySyncNotification{SyncType: waE2E.HistorySyncType_ON_DEMAND.Enum(),
			PeerDataRequestSessionID: proto.String(id)},
		chunk: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_ON_DEMAND.Enum(),
			Conversations: []*waHistorySync.Conversation{conv}},
	}
}

func matchChat(jid types.JID) func(*waHistorySync.Conversation) bool {
	return func(conv *waHistorySync.Conversation) bool { return conv.GetID() == jid.String() }
}

// isNotice says whether msg is a notice, such as the encryption notice, which mautrix-whatsapp skips.
func isNotice(msg *waHistorySync.HistorySyncMsg) bool {
	return msg.GetMessage().GetMessageStubType() != 0
}

// listHistoryIDs lists the ids of messages, oldest first, as the core's timeline orders them, but for notices.
func listHistoryIDs(messages []*waHistorySync.HistorySyncMsg) []string {
	ids := make([]string, 0, len(messages))
	for _, msg := range slices.Backward(messages) {
		if !isNotice(msg) {
			ids = append(ids, msg.GetMessage().GetKey().GetID())
		}
	}
	return ids
}

// linkedHistory is the pairing-history case's account, which the connector linked over the fake: the replay's phone
// pushes it history.
type linkedHistory struct {
	t       *testing.T
	server  *phone.Server
	started started
	account *bridgev2.UserLogin
	client  *connector.WhatsAppClient
	notice  *events.Message // the case's history notification, which each push varies
	pushes  int
}

// linkHistory links the account that sent notice, by pairing code, as the recording's device of the account.
func linkHistory(t *testing.T, notice *events.Message) *linkedHistory {
	server := phone.New(t)
	account := notice.Info.Sender
	handset := server.AddPhoneWithLID(user, types.JID{User: account.User, Device: 1, Server: account.Server})
	// The backfill queue and the Matrix side's history end once the bridge has stopped, which startBridge's cleanup
	// does before this one runs. A pass the stop meets as it closes the database waits out bridgev2's error backoff, a
	// minute, first.
	var queued, histories chan struct{}
	t.Cleanup(func() {
		if queued != nil {
			<-queued
			<-histories
		}
	})
	started := startBridge(t, server)
	u, err := started.br.GetUserByMXID(t.Context(), bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	process, err := started.network.CreateLogin(t.Context(), u, connector.LoginFlowIDPhone)
	if err != nil {
		t.Fatal(err)
	}
	step := linkByCode(nil)(t, process, handset)
	synctest.Wait()
	ul := step.CompleteParams.UserLogin
	// As bridge.Open starts them, until the bridge stops.
	queued, histories = make(chan struct{}), make(chan struct{})
	go func() {
		defer close(queued)
		started.br.RunBackfillQueue()
	}()
	go func() {
		defer close(histories)
		started.matrix.RunHistory(started.br.BackgroundCtx)
	}()
	if err := server.ShareAppStateKey(ul.Client.(*connector.WhatsAppClient).Client.Store.GetJID()); err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
	return &linkedHistory{t: t, server: server, started: started, account: ul, client: ul.Client.(*connector.WhatsAppClient),
		notice: notice}
}

// push has the phone keep chunk on the media host, the fake's media host fail its first fails fetches, and the phone
// send its notification of it, notice with what names the blob the fake's. It returns the notification sent.
func (h *linkedHistory) push(chunk *waHistorySync.HistorySync, notice *waE2E.HistorySyncNotification,
	fails int) *waE2E.HistorySyncNotification {
	kept := h.keep(chunk, notice)
	if fails > 0 {
		h.server.FailMedia(kept.GetDirectPath(), fails)
	}
	h.serve(kept)
	return kept
}

// pushReceived has the phone send chunk's long chat alone, made of held messages the chat received, a minute apart
// and the newest at newest, the newest unread of them unread as its unread count says. It returns the chat as the
// phone sent it.
func (h *linkedHistory) pushReceived(chunk *waHistorySync.HistorySync, held, unread int,
	newest time.Time) *waHistorySync.Conversation {
	pushed := proto.CloneOf(chunk)
	conv := pushed.Conversations[slices.IndexFunc(pushed.Conversations, matchChat(longChat))]
	received := slices.DeleteFunc(conv.Messages, func(msg *waHistorySync.HistorySyncMsg) bool {
		return isNotice(msg) || msg.GetMessage().GetKey().GetFromMe()
	})
	conv.Messages = makeMessages(received, held, 0)
	for i, msg := range conv.Messages {
		msg.Message.MessageTimestamp = proto.Uint64(uint64(newest.Add(-time.Duration(i) * time.Minute).Unix()))
	}
	conv.LastMsgTimestamp = proto.Uint64(uint64(newest.Unix()))
	conv.UnreadCount = proto.Uint32(uint32(unread))
	pushed.Conversations = []*waHistorySync.Conversation{conv}
	h.push(pushed, h.notice.Message.GetProtocolMessage().GetHistorySyncNotification(), 0)
	return conv
}

// keep has the phone keep chunk on the media host, and returns notice with what names the blob the fake's.
func (h *linkedHistory) keep(chunk *waHistorySync.HistorySync,
	notice *waE2E.HistorySyncNotification) *waE2E.HistorySyncNotification {
	kept, err := h.server.KeepMediaHistory(chunk, notice)
	if err != nil {
		h.t.Fatal(err)
	}
	return kept
}

// serve has the phone send kept, its notification of a chunk it keeps, in a message of its own, whose id it returns.
func (h *linkedHistory) serve(kept *waE2E.HistorySyncNotification) types.MessageID {
	h.pushes++
	msg := *h.notice
	msg.Info.ID = fmt.Sprintf("%s%02d", msg.Info.ID[:len(msg.Info.ID)-2], h.pushes)
	msg.Info.Timestamp = time.Now()
	protocol := proto.CloneOf(h.notice.Message.GetProtocolMessage())
	protocol.HistorySyncNotification = kept
	msg.Message = &waE2E.Message{ProtocolMessage: protocol}
	msg.RawMessage = msg.Message
	if err := h.server.ServePhoneMessage(h.client.Client.Store.GetJID(), &msg); err != nil {
		h.t.Fatal(err)
	}
	return msg.Info.ID
}

func (h *linkedHistory) findPortal(chat types.JID) *bridgev2.Portal {
	portal, err := h.started.br.GetExistingPortalByKey(h.t.Context(),
		networkid.PortalKey{ID: waid.MakePortalID(chat), Receiver: h.account.ID})
	if err != nil || portal == nil {
		h.t.Fatalf("the portal of %s: %v, %v", chat, portal, err)
	}
	return portal
}

// backfill starts one backfill of portal, as a full-sync command does. The queue takes it within queueTurn.
func (h *linkedHistory) backfill(portal *bridgev2.Portal) {
	h.started.br.WakeupBackfillQueue(&bridgev2.ManualBackfill{Source: h.account, Portal: portal})
}

// findRequest returns the id of sends' one message, an on-demand history request to the account's phone, which asks for
// the messages of conv before its oldest the core holds. Its timestamp is in seconds, as whatsmeow sends it.
func (h *linkedHistory) findRequest(conv *waHistorySync.Conversation, sends []phone.Send) string {
	if len(sends) != 1 {
		h.t.Fatalf("the connector sent %d messages; want one on-demand history request", len(sends))
	}
	operation := sends[0].Message.GetProtocolMessage().GetPeerDataOperationRequestMessage()
	request := operation.GetHistorySyncOnDemandRequest()
	oldest := conv.GetMessages()[len(conv.GetMessages())-1].GetMessage()
	switch {
	case operation.GetPeerDataOperationRequestType() != waE2E.PeerDataOperationRequestType_HISTORY_SYNC_ON_DEMAND:
		h.t.Fatalf("the connector sent %v; want an on-demand history request", sends[0].Message)
	case request.GetChatJID() != conv.GetID() || request.GetOldestMsgID() != oldest.GetKey().GetID() ||
		request.GetOldestMsgTimestampMS() != int64(oldest.GetMessageTimestamp()):
		h.t.Errorf("the request asks for %s before %s at %d; want %s before %s at %d s", request.GetChatJID(),
			request.GetOldestMsgID(), request.GetOldestMsgTimestampMS(), conv.GetID(), oldest.GetKey().GetID(),
			oldest.GetMessageTimestamp())
	}
	return sends[0].ID
}

// listMessageIDs lists the WhatsApp ids of the messages the core holds of chat, in its timeline's order.
func (h *linkedHistory) listMessageIDs(chat types.JID) []string {
	_, parts := h.loadChat(chat)
	ids := make([]string, 0, len(parts))
	for _, part := range parts {
		source := part.SourceID.String
		ids = append(ids, source[strings.LastIndex(source, ":")+1:])
	}
	return ids
}

// loadChat loads the core's row of chat and its parts, in its timeline's order.
func (h *linkedHistory) loadChat(chat types.JID) (row coredb.Chat, parts []coredb.Message) {
	ctx := h.t.Context()
	err := h.started.store.Read(ctx, func(q *coredb.Queries) (err error) {
		if row, err = q.LoadChat(ctx, h.findKey(chat)); err != nil {
			return err
		}
		parts, err = q.ListChatParts(ctx, row.ID)
		return err
	})
	if err != nil {
		h.t.Fatalf("the chat %s: %v", chat, err)
	}
	return row, parts
}

// checkTagged checks the pinned chat is pinned and the archived chat archived in the core, and the long chat neither.
func (h *linkedHistory) checkTagged(when string) {
	for chat, want := range map[types.JID][2]bool{pinnedChat: {true, false}, archivedChat: {false, true},
		longChat: {false, false}} {
		row, _ := h.loadChat(chat)
		if got := [2]bool{row.PinnedRank.Valid, row.Archived}; got != want {
			h.t.Errorf("%s, the chat %s is pinned, archived: %v; want %v", when, chat, got, want)
		}
	}
}

// findKey finds the core's key of chat's row.
func (h *linkedHistory) findKey(chat types.JID) string {
	return canon.FormatChatKey(h.started.network.GetName().NetworkID, string(h.account.ID), string(waid.MakePortalID(chat)))
}

// The history ring follows a full sync of one chat (RFC §6.4, HI-5). The pairing-history case's account links and its
// phone sends the long chat's sent messages, saying more remain on it. ObserveChat's row for the chat draws the ring:
//
//   - While the backfill queue takes what the phone sent, the dashed arm shows what is still to load, the filled arm
//     grows, and the faded arm, their sum, stays an estimate, since the phone keeps more.
//   - SetHistorySync switches the chat to full sync, which asks the phone for the messages before the chat's oldest.
//     That answer is lost, so once the full sync's step has passed, it asks again. The answer brings firstAnswer of
//     them and says more remain, so the full sync asks again on its own, and the next answer brings the rest, to the
//     chat's start.
//   - Then the total is exact, every message loaded, and the full sync asks for nothing more.
//
// Every row the ring draws has its total as loaded plus loading, and loaded never falls.
func TestTheHistoryRingFollowsAFullSyncOfAChatToItsStart(t *testing.T) {
	const firstAnswer, secondAnswer = 50, 30 // two requests' worth of older messages, as the phone answers them
	entries := phone.ReadRecordedCase(t, "pairing-history")
	notice, chunk := findRecentHistory(t, entries)
	synctest.Test(t, func(t *testing.T) {
		h := linkHistory(t, notice)
		pushed := rewriteChunk(chunk)
		long := pushed.Conversations[slices.IndexFunc(pushed.Conversations, matchChat(longChat))]
		ring := h.observeRing(longChat)
		h.push(pushed, notice.Message.GetProtocolMessage().GetHistorySyncNotification(), 0)
		time.Sleep(settle)
		if !slices.ContainsFunc(ring.listDrawn(), func(arms *corev1.ChatHistory) bool { return arms.Loading > 0 }) {
			t.Errorf("the ring drew %v while the queue loaded; want something loading", ring.listDrawn())
		}
		ring.checkDraws("once the queue has loaded what the phone sent", &corev1.ChatHistory{Total: sent, Loaded: sent,
			TotalEstimated: true, Sync: corev1.HistorySync_HISTORY_SYNC_DEFAULT})

		err := h.started.matrix.SetHistorySync(t.Context(), h.findKey(longChat), corev1.HistorySync_HISTORY_SYNC_FULL)
		if err != nil {
			t.Fatal(err)
		}
		time.Sleep(queueTurn)
		ring.checkDraws("in full sync", &corev1.ChatHistory{Total: sent, Loaded: sent, TotalEstimated: true,
			Sync: corev1.HistorySync_HISTORY_SYNC_FULL})
		lost := h.findRequest(long, h.server.ListSends())
		time.Sleep(history.Step)
		asked := h.findRequest(long, h.server.ListSends())
		if asked == lost {
			t.Errorf("the full sync asked again with the lost request's id %q", lost)
		}
		first := onDemand{chunk: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_ON_DEMAND.Enum(),
			Conversations: []*waHistorySync.Conversation{{ID: long.ID, Messages: makeMessages(long.GetMessages(), firstAnswer,
				sent),
				EndOfHistoryTransferType: waHistorySync.Conversation_COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY.Enum()}}},
			notice: &waE2E.HistorySyncNotification{SyncType: waE2E.HistorySyncType_ON_DEMAND.Enum(),
				PeerDataRequestSessionID: proto.String(asked)}}
		h.push(first.chunk, first.notice, 0)
		time.Sleep(settle)
		ring.checkDraws("after the first answer", &corev1.ChatHistory{Total: sent + firstAnswer, Loaded: sent + firstAnswer,
			TotalEstimated: true, Sync: corev1.HistorySync_HISTORY_SYNC_FULL})

		loaded := &waHistorySync.Conversation{ID: long.ID,
			Messages: slices.Concat(long.GetMessages(), first.chunk.Conversations[0].GetMessages())}
		rest := onDemand{chunk: &waHistorySync.HistorySync{SyncType: waHistorySync.HistorySync_ON_DEMAND.Enum(),
			Conversations: []*waHistorySync.Conversation{{ID: long.ID, Messages: makeMessages(long.GetMessages(), secondAnswer,
				sent+firstAnswer),
				EndOfHistoryTransferType: waHistorySync.Conversation_COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY.Enum()}}},
			notice: &waE2E.HistorySyncNotification{SyncType: waE2E.HistorySyncType_ON_DEMAND.Enum(),
				PeerDataRequestSessionID: proto.String(h.findRequest(loaded, h.server.ListSends()))}}
		h.push(rest.chunk, rest.notice, 0)
		time.Sleep(settle)
		all := uint64(sent + firstAnswer + secondAnswer)
		ring.checkDraws("at the chat's start", &corev1.ChatHistory{Total: all, Loaded: all,
			Sync: corev1.HistorySync_HISTORY_SYNC_FULL})
		time.Sleep(queueTurn)
		if sends := h.server.ListSends(); len(sends) > 0 {
			t.Errorf("the full sync sent %d messages at the chat's start; want none", len(sends))
		}

		var before uint64
		for _, arms := range ring.listDrawn() {
			if arms.Total != arms.Loaded+arms.Loading || arms.Loaded < before {
				t.Errorf("the ring drew %v after %d loaded; want its total as loaded plus loading, and none unloaded",
					arms, before)
			}
			before = arms.Loaded
		}
	})
}

// ring is the history ring of one chat, as ObserveChat's rows draw it: every history it has drawn, in order.
type ring struct {
	t     *testing.T
	mu    sync.Mutex
	draws []*corev1.ChatHistory
}

// observeRing lasts until the test ends.
func (h *linkedHistory) observeRing(chat types.JID) *ring {
	r := &ring{t: h.t}
	go func() {
		_ = h.started.store.ObserveChat(h.t.Context(), &corev1.ObserveChatRequest{ChatKey: h.findKey(chat)}, nil,
			func(update *corev1.ObserveChatResponse) error {
				r.mu.Lock()
				defer r.mu.Unlock()
				for _, row := range update.GetRows() {
					r.draws = append(r.draws, row.GetHistory())
				}
				return nil
			})
	}()
	synctest.Wait()
	return r
}

func (r *ring) listDrawn() []*corev1.ChatHistory {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.draws)
}

func (r *ring) checkDraws(when string, want *corev1.ChatHistory) {
	drawn := r.listDrawn()
	if len(drawn) == 0 || !proto.Equal(drawn[len(drawn)-1], want) {
		r.t.Errorf("%s, the ring draws %v; want %v", when, drawn[max(len(drawn)-1, 0):], want)
	}
}
