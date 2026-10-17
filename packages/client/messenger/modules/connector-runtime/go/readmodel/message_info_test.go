package readmodel

import (
	"testing"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

func TestReadMessageInfoNamesWhoReadAndWhoWasDeliveredAnOwnMessage(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.save(t, whatsAppMessage("club@g.us", "mine", "owner", "lunch at 12", 10))
	fixture.save(t, whatsAppMessage("club@g.us", "theirs", "wei", "ok", 11))
	roomID := fixture.room(t, "club@g.us", "")
	// The bridge sent the first message as the account (its double puppet), and the second as a person.
	fixture.exec(t, `INSERT INTO message(bridge_id, id, part_id, room_receiver, sender_mxid) VALUES (?, 'mine', '', 'owner', ?), (?, 'theirs', '', 'owner', '@ghost_wei:x')`,
		localmatrix.WhatsAppBridgeID, string(localmatrix.OwnerID), localmatrix.WhatsAppBridgeID)
	var eventID string
	if err := fixture.writer.QueryRowContext(fixture.ctx, `SELECT event_id FROM local_event WHERE message_id = 'mine'`).Scan(&eventID); err != nil {
		t.Fatal(err)
	}
	read := func(user string, upToMinute, atMinute int) {
		fixture.exec(t, `INSERT INTO local_read_marker(room_id, user_id, event_id, read_up_to, read_at) VALUES (?, ?, ?, ?, ?)`,
			roomID, ghostMXID(user), "$x", baseTime.Add(time.Duration(upToMinute)*time.Minute).UnixMilli(), baseTime.Add(time.Duration(atMinute)*time.Minute).UnixMilli())
	}
	read("mum", 12, 40)
	read("ann", 10, 20)
	// Read up to a message before this one: not read.
	read("bob", 5, 30)
	// The account's own read is not a reader.
	fixture.exec(t, `INSERT INTO local_read_marker(room_id, user_id, event_id, read_up_to, read_at) VALUES (?, ?, '$y', ?, ?)`,
		roomID, string(localmatrix.OwnerID), baseTime.UnixMilli()+3_600_000, baseTime.UnixMilli()+3_600_000)
	fixture.exec(t, `INSERT INTO local_delivery(room_id, event_id, user_id, delivered_at) VALUES (?, ?, ?, ?)`,
		roomID, eventID, ghostMXID("ann"), baseTime.Add(11*time.Minute).UnixMilli())
	fixture.exec(t, `INSERT INTO local_delivery(room_id, event_id, user_id, delivered_at) VALUES (?, ?, ?, ?)`,
		roomID, eventID, ghostMXID("bob"), baseTime.Add(12*time.Minute).UnixMilli())
	chatKey := localmatrix.ChatKey("whatsapp", "owner", "club@g.us")

	info, err := ReadMessageInfo(fixture.ctx, fixture.readers, MessageInfoQuery{Network: "whatsapp", ChatKey: chatKey, MessageID: "mine", Limit: 10})
	if err != nil || !info.Found || !info.Mine || !info.SentAt.Equal(baseTime.Add(10*time.Minute)) {
		t.Fatalf("info = %+v, %v", info, err)
	}
	if info.Read.Total != 2 || len(info.Read.People) != 2 || info.Read.People[0].UserID != "ann" || info.Read.People[1].UserID != "mum" ||
		!info.Read.People[0].At.Equal(baseTime.Add(20*time.Minute)) {
		t.Fatalf("read = %+v", info.Read)
	}
	if info.Delivered.Total != 2 || len(info.Delivered.People) != 2 || info.Delivered.People[0].UserID != "ann" || info.Delivered.People[1].UserID != "bob" {
		t.Fatalf("delivered = %+v", info.Delivered)
	}
	// The lists are bounded; the totals are not.
	short, err := ReadMessageInfo(fixture.ctx, fixture.readers, MessageInfoQuery{Network: "whatsapp", ChatKey: chatKey, MessageID: "mine", Limit: 1})
	if err != nil || short.Read.Total != 2 || len(short.Read.People) != 1 || short.Delivered.Total != 2 || len(short.Delivered.People) != 1 {
		t.Fatalf("a bounded read = %+v, %v", short, err)
	}
	// Another person's message has no receipts, and a message the chat lacks is not found.
	theirs, err := ReadMessageInfo(fixture.ctx, fixture.readers, MessageInfoQuery{Network: "whatsapp", ChatKey: chatKey, MessageID: "theirs", Limit: 10})
	if err != nil || !theirs.Found || theirs.Mine || len(theirs.Read.People) != 0 {
		t.Fatalf("another person's message = %+v, %v", theirs, err)
	}
	missing, err := ReadMessageInfo(fixture.ctx, fixture.readers, MessageInfoQuery{Network: "whatsapp", ChatKey: chatKey, MessageID: "none", Limit: 10})
	if err != nil || missing.Found {
		t.Fatalf("a missing message = %+v, %v", missing, err)
	}
	if _, err := ReadMessageInfo(fixture.ctx, fixture.readers, MessageInfoQuery{Network: "whatsapp", ChatKey: chatKey, MessageID: "mine"}); err == nil {
		t.Fatal("a read with no limit was accepted")
	}
}
