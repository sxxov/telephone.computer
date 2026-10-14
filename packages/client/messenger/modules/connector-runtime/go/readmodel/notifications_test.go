package readmodel

import (
	"strconv"
	"strings"
	"testing"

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
