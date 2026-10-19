package mobile

import (
	"fmt"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// A mute only ever comes from the source (WhatsApp syncs the owner's mute from
// another device at any time), so it must apply to a chat that already exists,
// and a muted chat must stay quiet until it is unmuted. Upstream bridgev2
// applies a mute only when the portal is created unless mute_only_on_create is
// off (connector_config.go), which left a chat muted later still notifying.

func (fixture *chatFixture) muteOnAnotherDevice(chat types.JID, muted bool) {
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Mute{
		JID: chat, Timestamp: time.Now(), Action: &waSyncAction.MuteAction{Muted: proto.Bool(muted)},
	})
}

func (fixture *chatFixture) hearAgain(t *testing.T, chat types.JID, id, text string) {
	t.Helper()
	fixture.client.Client.DangerousInternals().DispatchEvent(&events.Message{
		Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chat, Sender: chat},
			ID: types.MessageID(id), Timestamp: time.Now().Truncate(time.Second)},
		Message: &waE2E.Message{Conversation: proto.String(text)},
	})
	fixture.waitFor(t, "the message "+id, `SELECT count(*) FROM local_event WHERE portal_id = ? AND text = ?`, chat.String(), text)
}

func (fixture *chatFixture) notified(t *testing.T, after string) (titles []string, cursor string) {
	t.Helper()
	encoded, err := fixture.runtime.ReadNewNotifications(after)
	batch := decodeBatch(t, encoded, err)
	for _, chat := range batch.Chats {
		titles = append(titles, chat.Title)
	}
	return titles, batch.Cursor
}

func TestAChatMutedOnAnotherDeviceAfterItExistsStaysQuietUntilUnmuted(t *testing.T) {
	fixture := newChatFixture(t, "60123456907")
	peer := fixture.hearFromPeer(t, "2055550107")
	armed, err := fixture.runtime.NotificationCursor()
	if err != nil {
		t.Fatal(err)
	}
	const inMuteRoom = `SELECT count(*) FROM local_room AS room JOIN portal AS p ON p.mxid = room.room_id
		WHERE p.id = ? AND room.mute_until != '' AND julianday(room.mute_until) %s julianday('now')`

	fixture.muteOnAnotherDevice(peer, true)
	fixture.waitFor(t, "the chat's mute", fmt.Sprintf(inMuteRoom, ">"), peer.String())
	fixture.hearAgain(t, peer, "3EB0WHILEMUTED", "Are you free tonight?")
	titles, cursor := fixture.notified(t, armed)
	if len(titles) != 0 {
		t.Fatalf("a muted chat notified: %v", titles)
	}

	fixture.muteOnAnotherDevice(peer, false)
	fixture.waitFor(t, "the chat's unmute", fmt.Sprintf(inMuteRoom, "<"), peer.String())
	fixture.hearAgain(t, peer, "3EB0AFTERUNMUTE", "Call me when you can")
	titles, _ = fixture.notified(t, cursor)
	if len(titles) != 1 {
		t.Fatalf("an unmuted chat notified %v, want its one chat", titles)
	}
}
