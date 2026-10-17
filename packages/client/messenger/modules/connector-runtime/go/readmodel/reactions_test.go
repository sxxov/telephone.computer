package readmodel

import (
	"testing"

	"telephone.computer/connector-runtime/localmatrix"
)

func (fixture readModelFixture) react(t *testing.T, message, sender, mxid, emoji string, timestamp int64) {
	t.Helper()
	fixture.exec(t, `INSERT INTO reaction(bridge_id, message_id, message_part_id, sender_id, sender_mxid, emoji_id, room_id,
		room_receiver, mxid, timestamp, emoji) VALUES (?, ?, '', ?, ?, '', 'club@g.us', 'owner', ?, ?, ?)`,
		localmatrix.WhatsAppBridgeID, message, sender, mxid, "$"+message+sender, timestamp, emoji)
}

func TestReadReactionsCountsEachEmojiMostUsedFirstAndMarksTheLinkedAccounts(t *testing.T) {
	fixture := openReadModelFixture(t)
	fixture.save(t, whatsAppMessage("club@g.us", "m1", "wei", "lunch?", 1))
	fixture.save(t, whatsAppMessage("club@g.us", "m2", "wei", "ok", 2))
	fixture.save(t, whatsAppMessage("other@g.us", "m1", "wei", "elsewhere", 3))
	owner := string(localmatrix.OwnerID)
	fixture.react(t, "m1", "mum", "@ghost_mum:x", "❤️", 10)
	fixture.react(t, "m1", "ann", "@ghost_ann:x", "👍", 11)
	fixture.react(t, "m1", "bob", "@ghost_bob:x", "👍", 12)
	fixture.react(t, "m1", "owner", owner, "😂", 13)
	fixture.react(t, "m2", "owner", owner, "👍", 14)
	// The same message id in another chat is not this chat's.
	fixture.exec(t, `INSERT INTO reaction(bridge_id, message_id, message_part_id, sender_id, sender_mxid, emoji_id, room_id,
		room_receiver, mxid, timestamp, emoji) VALUES (?, 'm1', '', 'zed', '@ghost_zed:x', '', 'other@g.us', 'owner', '$z', 15, '🔥')`,
		localmatrix.WhatsAppBridgeID)
	chatKey := localmatrix.ChatKey("whatsapp", "owner", "club@g.us")

	got, err := ReadReactions(fixture.ctx, fixture.readers, ReactionsQuery{Network: "whatsapp", ChatKey: chatKey, MessageIDs: []string{"m1", "m2", "none"}})
	if err != nil || !got.Found || len(got.Messages) != 2 {
		t.Fatalf("reactions = %+v, %v", got, err)
	}
	first := got.Messages[0]
	if first.MessageID != "m1" || len(first.Reactions) != 3 ||
		first.Reactions[0] != (ReactionCount{Emoji: "👍", Count: 2}) ||
		first.Reactions[1] != (ReactionCount{Emoji: "❤️", Count: 1}) ||
		first.Reactions[2] != (ReactionCount{Emoji: "😂", Count: 1, Mine: true}) {
		t.Fatalf("m1's reactions = %+v", first.Reactions)
	}
	if second := got.Messages[1]; second.MessageID != "m2" || len(second.Reactions) != 1 || !second.Reactions[0].Mine {
		t.Fatalf("m2's reactions = %+v", second)
	}
	missing, err := ReadReactions(fixture.ctx, fixture.readers, ReactionsQuery{Network: "whatsapp", ChatKey: localmatrix.ChatKey("whatsapp", "owner", "none@g.us"), MessageIDs: []string{"m1"}})
	if err != nil || missing.Found {
		t.Fatalf("an unknown chat = %+v, %v", missing, err)
	}
	if _, err := ReadReactions(fixture.ctx, fixture.readers, ReactionsQuery{Network: "whatsapp", ChatKey: chatKey}); err == nil {
		t.Fatal("a read of no messages was accepted")
	}
}
