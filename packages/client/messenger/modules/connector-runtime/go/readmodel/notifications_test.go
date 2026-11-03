package readmodel

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func notificationTexts(page Notifications) string {
	texts := make([]string, 0, len(page.Messages))
	for _, message := range page.Messages {
		texts = append(texts, message.Text)
	}
	return strings.Join(texts, "|")
}

func TestReadNotificationsShowsUnreadIncomingMessagesAfterThePreviousPass(t *testing.T) {
	fixture := openReadModelFixture(t)
	// A direct chat has no name of its own: it is titled by the other person.
	fixture.exec(t, `INSERT INTO portal(bridge_id,id,receiver,name,avatar_mxc,room_type,other_user_id) VALUES (?,?,?,?,?,?,?),(?,?,?,?,?,?,?)`,
		localmatrix.WhatsAppBridgeID, "falcon", "owner", "Project Falcon", "", "", nil,
		localmatrix.WhatsAppBridgeID, "aisha", "owner", "", "", "dm", "aisha")
	fixture.exec(t, `INSERT INTO ghost(bridge_id,id,name,avatar_mxc) VALUES (?,?,?,?),(?,?,?,?)`,
		localmatrix.WhatsAppBridgeID, "ben", "Ben Tan", "", localmatrix.WhatsAppBridgeID, "aisha", "Aisha Rahman", "")
	seen := fixture.save(t, whatsAppMessage("falcon", "old", "ben", "seen by an earlier pass", 0))
	read := fixture.save(t, whatsAppMessage("aisha", "read", "aisha", "already read", 1))
	var readEvent, roomID string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_event WHERE sequence=?`, read).Scan(&readEvent); err != nil {
		t.Fatal(err)
	}
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT room_id FROM local_chat WHERE portal_id='aisha'`).Scan(&roomID); err != nil {
		t.Fatal(err)
	}
	fixture.exec(t, `INSERT INTO local_room(room_id,name,topic,is_direct,read_event_id) VALUES (?,?,?,?,?)`, roomID, "Aisha", "", 1, readEvent)
	fixture.save(t, whatsAppMessage("falcon", "mine", "owner", "my own reply", 2))
	photo := whatsAppMessage("aisha", "photo", "aisha", "", 3)
	photo.MediaHandle = "mxc://" + localmatrix.ServerName + "/" + strings.Repeat("c", 48)
	fixture.save(t, photo)
	removed := fixture.save(t, whatsAppMessage("falcon", "gone", "ben", "removed before the pass", 4))
	var removedEvent string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_event WHERE sequence=?`, removed).Scan(&removedEvent); err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.store.SaveRemoval(fixture.ctx, localmatrix.InboundRemoval{Network: "whatsapp", AccountID: "owner", PortalID: "falcon",
		ReceiverID: "owner", MessageID: "gone", MappedEventID: removedEvent}); err != nil {
		t.Fatal(err)
	}
	newest := fixture.save(t, whatsAppMessage("falcon", "new", "ben", "Who can send the deck?", 5))
	fixture.save(t, whatsAppMessage("stranger", "unknown", "nobody", "no names known", 6))

	page, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", After: seen, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := notificationTexts(page), "no names known|Who can send the deck?|"; got != want {
		t.Fatalf("notified %q, want unread incoming messages after the pass, newest first: %q", got, want)
	}
	if page.More || page.Last <= newest {
		t.Fatalf("page bounds: more %v, last %d after newest %d", page.More, page.Last, newest)
	}
	stranger, deck, picture := page.Messages[0], page.Messages[1], page.Messages[2]
	if stranger.ChatTitle != nil || stranger.SenderName != nil || stranger.SenderID != "nobody" || !stranger.Group {
		t.Fatalf("a chat the bridge has not named: %+v", stranger)
	}
	if deck.Sequence != newest || deck.ChatKey != localmatrix.ChatKey("whatsapp", "owner", "falcon") || !deck.Group ||
		deck.ChatTitle == nil || *deck.ChatTitle != "Project Falcon" || deck.SenderName == nil || *deck.SenderName != "Ben Tan" {
		t.Fatalf("group message: %+v", deck)
	}
	if picture.Group || !picture.Media || picture.SenderName == nil || *picture.SenderName != "Aisha Rahman" ||
		picture.ChatTitle == nil || *picture.ChatTitle != "Aisha Rahman" {
		t.Fatalf("direct media message: %+v", picture)
	}

	again, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", After: page.Last, Limit: 10})
	if err != nil || len(again.Messages) != 0 || again.Last != page.Last {
		t.Fatalf("a pass after the last one shows nothing: %+v, %v", again, err)
	}
}

func TestReadNotificationsKeepsTheNewestWithinTheLimit(t *testing.T) {
	fixture := openReadModelFixture(t)
	for index := range 5 {
		fixture.save(t, whatsAppMessage("busy", "m"+strconv.Itoa(index), "peer", "message "+strconv.Itoa(index), index))
	}
	page, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", Limit: 2})
	if err != nil || notificationTexts(page) != "message 4|message 3" || !page.More {
		t.Fatalf("limited pass: %+v, %v", page, err)
	}
	if _, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", Limit: 0}); err != ErrInvalidQuery {
		t.Fatalf("zero limit: %v", err)
	}
	if _, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", After: -1, Limit: 1}); err != ErrInvalidQuery {
		t.Fatalf("negative cursor: %v", err)
	}
}

func TestReadNotificationsLeavesOutHistoryAndMutedChats(t *testing.T) {
	fixture := openReadModelFixture(t)
	// The account was linked at 08:10:00.5; WhatsApp then hands over history sent before that.
	linkedAt := baseTime.Add(10*time.Minute + 500*time.Millisecond)
	fixture.exec(t, `INSERT INTO local_account_lineage(network,account_id,bridge_id,owner_id,connection_id,attempt_id,epoch,recorded_at)
		VALUES ('whatsapp','owner',?,?,?,'attempt',?,?)`, localmatrix.WhatsAppBridgeID, localmatrix.OwnerID,
		fixture.store.ConnectionID(), strings.Repeat("e", 48), linkedAt.Format(time.RFC3339Nano))
	fixture.save(t, whatsAppMessage("aisha", "history", "aisha", "sent before linking", 5))
	fixture.save(t, whatsAppMessage("aisha", "linking", "aisha", "sent the second it linked", 10))
	fixture.save(t, whatsAppMessage("aisha", "later", "aisha", "sent after linking", 20))
	for _, muted := range []struct {
		chat  string
		until time.Time
	}{
		{"quiet", baseTime.Add(2 * time.Hour)},
		// bridgev2's event.MutedForever and bridgev2.Unmuted.
		{"forever", time.Date(9999, 12, 31, 23, 59, 59, 999999999, time.UTC)},
		{"unmuted", time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)},
	} {
		chat, until := muted.chat, muted.until
		fixture.save(t, whatsAppMessage(chat, chat, "peer", "in "+chat, 30))
		var roomID string
		if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT room_id FROM local_chat WHERE portal_id=?`, chat).Scan(&roomID); err != nil {
			t.Fatal(err)
		}
		fixture.exec(t, `INSERT INTO local_room(room_id,name,topic,is_direct,mute_until) VALUES (?,?,?,?,?)`,
			roomID, chat, "", 0, until.Format(time.RFC3339Nano))
	}
	now := baseTime.Add(time.Hour)
	page, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", Now: now, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := notificationTexts(page), "in unmuted|sent after linking|sent the second it linked"; got != want {
		t.Fatalf("notified %q, want messages sent since linking in unmuted chats: %q", got, want)
	}
	// A cursor armed at 08:20:00.7 keeps what was sent from 08:20:00 on.
	armed := baseTime.Add(20*time.Minute + 700*time.Millisecond)
	page, err = ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", NotBefore: armed, Now: now, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := notificationTexts(page), "in unmuted|sent after linking"; got != want {
		t.Fatalf("notified %q after arming, want %q", got, want)
	}
	// Once the mute ends the chat notifies again.
	page, err = ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", NotBefore: armed, Now: baseTime.Add(3 * time.Hour), Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := notificationTexts(page), "in unmuted|in quiet|sent after linking"; got != want {
		t.Fatalf("notified %q after the mute ended, want %q", got, want)
	}
}

func TestReadNotificationsCountsWhatEachRuleLeftOut(t *testing.T) {
	fixture := openReadModelFixture(t)
	event := func(sequence int64) string {
		var eventID string
		if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_event WHERE sequence=?`, sequence).Scan(&eventID); err != nil {
			t.Fatal(err)
		}
		return eventID
	}
	seen := fixture.save(t, whatsAppMessage("aisha", "seen", "aisha", "seen by an earlier pass", 0))
	fixture.save(t, whatsAppMessage("aisha", "history", "aisha", "sent before arming", 5))
	fixture.save(t, whatsAppMessage("aisha", "mine", "owner", "my reply from the phone", 20))
	read := fixture.save(t, whatsAppMessage("aisha", "read", "aisha", "read on the phone", 21))
	fixture.save(t, whatsAppMessage("aisha", "news", "aisha", "Are you coming?", 22))
	fixture.save(t, whatsAppMessage("quiet", "muted", "peer", "in a muted chat", 23))
	mutedRead := fixture.save(t, whatsAppMessage("quiet", "muted-read", "peer", "read in a muted chat", 24))
	fixture.save(t, whatsAppMessage("quiet", "muted-mine", "owner", "mine in a muted chat", 25))
	fixture.exec(t, `UPDATE local_room SET read_event_id=? WHERE room_id=?`, event(read), fixture.room(t, "aisha", ""))
	fixture.exec(t, `UPDATE local_room SET read_event_id=? WHERE room_id=?`, event(mutedRead),
		fixture.room(t, "quiet", baseTime.Add(2*time.Hour).Format(time.RFC3339Nano)))

	page, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", After: seen,
		NotBefore: baseTime.Add(10 * time.Minute), Now: baseTime.Add(time.Hour), Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := notificationTexts(page), "Are you coming?"; got != want {
		t.Fatalf("notified %q, want %q", got, want)
	}
	// Each message counts once, by the first rule it fails: own, then history, then muted, then read.
	if want := (Left{Own: 2, History: 1, Muted: 2, Read: 1}); page.Left != want {
		t.Fatalf("left out %+v, want %+v", page.Left, want)
	}
	again, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp", After: page.Last,
		Now: baseTime.Add(time.Hour), Limit: 10})
	if err != nil || again.Left != (Left{}) || again.CountFailed != nil {
		t.Fatalf("a pass after the last one counts nothing: %+v, %v, %v", again.Left, again.CountFailed, err)
	}
}

func TestReadNotificationsShowsWhatItReadWhenItsCountFails(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.save(t, whatsAppMessage("aisha", "mine", "owner", "my reply from the phone", 20))
	fixture.save(t, whatsAppMessage("aisha", "news", "aisha", "Are you coming?", 22))
	counted := leftOut
	leftOut = `SELECT no_such_column FROM local_event`
	t.Cleanup(func() { leftOut = counted })

	page, err := ReadNotifications(fixture.ctx, fixture.readers, NotificationQuery{Network: "whatsapp",
		Now: baseTime.Add(time.Hour), Limit: 10})
	if err != nil {
		t.Fatalf("a failed count failed the pass: %v", err)
	}
	if got, want := notificationTexts(page), "Are you coming?"; got != want {
		t.Fatalf("notified %q, want %q", got, want)
	}
	if page.CountFailed == nil || page.Left != (Left{}) {
		t.Fatalf("the failed count reads as %+v, %v", page.Left, page.CountFailed)
	}
}
