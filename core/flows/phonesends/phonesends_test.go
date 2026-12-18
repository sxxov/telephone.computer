package phonesends_test

import (
	"bytes"
	"slices"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"telephone.computer/core"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/core/replay"
	"telephone.computer/core/replay/player"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
)

// user is the account the fake's phone pairs the core to.
const user = "15550000001"

func TestTheTimelineShowsThePhonesMessagesReactionsAndEdit(t *testing.T) {
	t.Parallel()
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", "phone-sends")))
	if err != nil {
		t.Fatal(err)
	}
	var texts []*events.Message
	for _, entry := range entries {
		if message, ok := entry.Decoded.(*events.Message); ok && message.Message.GetReactionMessage() == nil {
			texts = append(texts, message)
		}
	}
	if len(texts) == 0 {
		t.Fatal("phone-sends holds no text the phone sent")
	}
	target := texts[0]
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		handset := server.AddPhoneWithLID(user, phone.FindRecordedCompanion(t, entries))
		c, network := linkCore(t, server, handset)
		// Bridgev2 creates the portal under the account's LID as the first text arrives.
		chat := canon.FormatChatKey(network.Connector.GetName().NetworkID, user, string(waid.MakePortalID(target.Info.Chat)))
		var reacted bool
		for _, entry := range entries {
			if message, ok := entry.Decoded.(*events.Message); ok {
				if err := server.ServePhoneMessage(handset.FindCompanion(), message); err != nil {
					t.Fatalf("line %d: %v", entry.Seq, err)
				}
				synctest.Wait()
				if reaction := message.Message.GetReactionMessage(); reaction != nil {
					if reaction.GetKey().GetID() != target.Info.ID {
						t.Fatal("the recorded reaction targets a different message")
					}
					checkPhoneReaction(t, c.Services.Chat, chat, reaction.GetText())
					reacted = reacted || reaction.GetText() != ""
				}
			}
		}
		if !reacted {
			t.Fatal("phone-sends contains no reaction add")
		}
		rows := app.ReadTimeline(t, c.Services.Chat, chat)
		if len(rows) != len(texts) {
			t.Fatalf("the account's own chat %s shows %d rows; want the phone's %d texts", chat, len(rows), len(texts))
		}
		for i, row := range rows {
			if !row.GetFromMe() || row.GetStatus() != corev1.MessageStatus_MESSAGE_STATUS_SENT {
				t.Errorf("row %d is from me %t, %s; want from me, sent", i, row.GetFromMe(), row.GetStatus())
			}
		}
		if err := server.ServePhoneMessage(handset.FindCompanion(), makePhoneEdit(target)); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		edited := app.ReadTimeline(t, c.Services.Chat, chat)
		if len(edited) != len(rows) || edited[0].GetKey() != rows[0].GetKey() {
			t.Fatal("the edit should update the existing row")
		}
		if !edited[0].GetEdited() || edited[0].GetText() != sink.Sentinel {
			t.Error("the edited row is missing its new content or edit mark")
		}
	})
}

// The pairing-history case's phone links the core and sends its recent history, whose chat with a message the user
// received holds it unread. The user marks the chat unread on the phone: WhatsApp keeps the unread message and its
// ticks and adds the unread dot, so the chat here does the same. Then the user marks it read on the phone, which reads
// the chat here and takes the dot away.
func TestAChatMarkedUnreadOnThePhoneIsUnreadHereUntilItIsMarkedRead(t *testing.T) {
	t.Parallel()
	notice, chunk := phone.FindRecentHistory(t, phone.ReadRecordedCase(t, "pairing-history"))
	pushed := proto.CloneOf(chunk)
	conv := pushed.Conversations[slices.IndexFunc(pushed.Conversations, func(conv *waHistorySync.Conversation) bool {
		newest := conv.GetMessages()[0].GetMessage()
		return newest.GetMessageStubType() == 0 && !newest.GetKey().GetFromMe()
	})]
	conv.UnreadCount = proto.Uint32(1)
	pushed.Conversations = []*waHistorySync.Conversation{conv}
	chat, err := types.ParseJID(conv.GetID())
	if err != nil {
		t.Fatal(err)
	}
	// The scrubber moves the case's times past the test's clock, and a mark reads the chat up to its own time, so the
	// phone marks after the chat's newest message.
	markedAt := time.Unix(int64(conv.GetMessages()[0].GetMessage().GetMessageTimestamp()), 0).Add(time.Minute)
	synctest.Test(t, func(t *testing.T) {
		server := phone.New(t)
		account := notice.Info.Sender
		handset := server.AddPhoneWithLID(user, player.MakeCompanionLID(account))
		c, network := linkCore(t, server, handset)
		companion := handset.FindCompanion()
		if err := server.ShareAppStateKey(companion); err != nil {
			t.Fatal(err)
		}
		kept, err := server.KeepMediaHistory(pushed, notice.Message.GetProtocolMessage().GetHistorySyncNotification())
		if err != nil {
			t.Fatal(err)
		}
		if err := server.ServeHistoryNotification(companion, notice, kept); err != nil {
			t.Fatal(err)
		}
		// Long enough for the history download and the backfill queue's batches.
		time.Sleep(time.Hour)
		key := canon.FormatChatKey(network.Connector.GetName().NetworkID, user, string(waid.MakePortalID(chat)))
		before, beforeRows := readInboxRow(t, c, key), app.ReadTimeline(t, c.Services.Chat, key)
		if before.GetUnread() != 1 || before.GetMarkedUnread() {
			t.Fatalf("before the mark the chat has %d unread, marked unread %v; want 1, not marked",
				before.GetUnread(), before.GetMarkedUnread())
		}

		markChatAsReadOnPhone(t, server, companion, chat, false, markedAt)
		row, rows := readInboxRow(t, c, key), app.ReadTimeline(t, c.Services.Chat, key)
		if !row.GetMarkedUnread() || row.GetUnread() != 1 {
			t.Errorf("after a mark unread on the phone the chat has %d unread, marked unread %v; want 1, marked",
				row.GetUnread(), row.GetMarkedUnread())
		}
		if len(rows) != len(beforeRows) {
			t.Fatalf("after a mark unread on the phone the chat shows %d rows; want the %d it showed",
				len(rows), len(beforeRows))
		}
		for i := range rows {
			if rows[i].GetStatus() != beforeRows[i].GetStatus() {
				t.Errorf("after a mark unread on the phone row %d is %v; want it as it was, %v",
					i, rows[i].GetStatus(), beforeRows[i].GetStatus())
			}
		}

		markChatAsReadOnPhone(t, server, companion, chat, true, markedAt.Add(time.Minute))
		if row := readInboxRow(t, c, key); row.GetMarkedUnread() || row.GetUnread() != 0 {
			t.Errorf("after a mark read on the phone the chat has %d unread, marked unread %v; want none, not marked",
				row.GetUnread(), row.GetMarkedUnread())
		}
	})
}

// linkCore starts a core over server's WhatsApp and links the account of handset to it by pairing code. The core
// closes as the test ends.
func linkCore(t *testing.T, server *phone.Server, handset *player.Phone) (*core.Core, *bridge.Network) {
	network := whatsapp.New()
	c := launch.StartCore(t, network, server, t.TempDir())
	t.Cleanup(func() {
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	})
	app.LinkByCode(t, c.Services.Account, "Pairing code", user, handset.EnterPairingCode)
	synctest.Wait()
	return c, network
}

// readInboxRow returns the chat list's row of the chat with key.
func readInboxRow(t *testing.T, c *core.Core, key string) *corev1.InboxRow {
	rows := app.ReadInbox(t, c.Services.Inbox)
	i := slices.IndexFunc(rows, func(row *corev1.InboxRow) bool { return row.GetKey() == key })
	if i < 0 {
		t.Fatalf("the chat list holds no row of %s", key)
	}
	return rows[i]
}

// markChatAsReadOnPhone has the account's phone mark chat read or unread at a time, which WhatsApp tells the
// companion as an app-state mutation, and waits for the core to write it.
func markChatAsReadOnPhone(t *testing.T, server *phone.Server, to, chat types.JID, read bool, at time.Time) {
	err := server.ServeAppState(to, &events.AppState{
		Index: []string{appstate.IndexMarkChatAsRead, chat.String()},
		SyncActionValue: &waSyncAction.SyncActionValue{Timestamp: proto.Int64(at.UnixMilli()),
			MarkChatAsReadAction: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(read)}},
	})
	if err != nil {
		t.Fatal(err)
	}
	synctest.Wait()
}

func checkPhoneReaction(t *testing.T, chat corev1.ChatService, key, emoji string) {
	rows := app.ReadTimeline(t, chat, key)
	if len(rows) == 0 {
		t.Fatal("the reacted-to message is missing")
	}
	reactions := rows[0].GetReactions()
	if emoji == "" {
		if len(reactions) != 0 {
			t.Error("the removed reaction is still visible")
		}
		return
	}
	if len(reactions) != 1 || reactions[0].GetEmoji() != emoji ||
		reactions[0].GetCount() != 1 || !reactions[0].GetMine() {
		t.Error("the first row is missing the user's reaction")
	}
}

func makePhoneEdit(target *events.Message) *events.Message {
	info := target.Info
	info.ID += "-edit"
	info.Timestamp = info.Timestamp.Add(time.Second)
	info.Edit = types.EditAttributeMessageEdit
	// The recording has no edit. Let whatsmeow build one for the recorded message.
	edit := new(whatsmeow.Client).BuildEdit(info.Chat, target.Info.ID, &waE2E.Message{Conversation: new(sink.Sentinel)})
	return &events.Message{Info: info, RawMessage: &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{
		DestinationJID: new(info.Chat.String()), Message: edit,
	}}}
}

// A message the user forwards from the phone shows as WhatsApp's forwarded message: the message itself under a
// "↷ Forwarded" notice, since the row has no forward mark of its own, and a location with no text, as one not forwarded
// does. Each is the phone-sends case's first text, its message replaced by the forwarded kind. A forwarded photo or
// voice note is core/bridge's to check, as the core takes no contact's media yet.
func TestAForwardedMessageShowsAsTheMessageUnderAForwardedNotice(t *testing.T) {
	t.Parallel()
	entries, err := replay.ReadRecording(bytes.NewReader(recordings.ReadCase(t, "whatsapp", "phone-sends")))
	if err != nil {
		t.Fatal(err)
	}
	i := slices.IndexFunc(entries, func(entry replay.RecordingEntry) bool {
		message, ok := entry.Decoded.(*events.Message)
		return ok && message.Message.GetReactionMessage() == nil
	})
	if i < 0 {
		t.Fatal("phone-sends holds no text the phone sent")
	}
	target := entries[i].Decoded.(*events.Message)
	forwarded := &waE2E.ContextInfo{IsForwarded: proto.Bool(true), ForwardingScore: proto.Uint32(1)}
	for name, tc := range map[string]struct {
		message *waE2E.Message
		text    string
		kind    corev1.MediaKind
	}{
		"a text": {message: &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{
			Text: proto.String(sink.Sentinel), ContextInfo: forwarded}},
			text: "↷ Forwarded\n\n" + sink.Sentinel, kind: corev1.MediaKind_MEDIA_KIND_NONE},
		"a location": {message: &waE2E.Message{LocationMessage: &waE2E.LocationMessage{
			DegreesLatitude: proto.Float64(52.37), DegreesLongitude: proto.Float64(4.89), ContextInfo: forwarded}},
			kind: corev1.MediaKind_MEDIA_KIND_LOCATION},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				server := phone.New(t)
				handset := server.AddPhoneWithLID(user, phone.FindRecordedCompanion(t, entries))
				c, network := linkCore(t, server, handset)
				chat := canon.FormatChatKey(network.Connector.GetName().NetworkID, user,
					string(waid.MakePortalID(target.Info.Chat)))
				sent := *target
				sent.Message, sent.RawMessage = nil, &waE2E.Message{DeviceSentMessage: &waE2E.DeviceSentMessage{
					DestinationJID: proto.String(target.Info.Chat.String()), Message: tc.message}}
				if err := server.ServePhoneMessage(handset.FindCompanion(), &sent); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				rows := app.ReadTimeline(t, c.Services.Chat, chat)
				if len(rows) != 1 {
					t.Fatalf("the chat shows %d rows; want the forwarded message", len(rows))
				}
				if kind := rows[0].GetSummary().GetMediaKind(); rows[0].GetText() != tc.text || kind != tc.kind {
					t.Errorf("the row shows %q, %s; want %q, %s", rows[0].GetText(), kind, tc.text, tc.kind)
				}
			})
		})
	}
}
