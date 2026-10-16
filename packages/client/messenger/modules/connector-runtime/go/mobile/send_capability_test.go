package mobile

import (
	"context"
	"strings"
	"testing"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

// What a WhatsApp chat takes from the app (M15): the same room features the
// send path checks, and only the chats the app sends to. The Messenger and
// Instagram chats are in send_meta_test.go.

func TestSendCapabilityOfWhatsAppChatsFollowsTheirRoomFeatures(t *testing.T) {
	fixture := newSendFixture(t, "60123456890")
	ctx := context.Background()
	read := func(chat chatRef) readSendCapabilityResponse {
		return callNative[readSendCapabilityResponse](t, fixture.runtime, "readSendCapability", sendRequest(fixture.runtime, chat, nil))
	}
	ordinary := read(fixture.chat)
	if !ordinary.CanSend || !ordinary.CanReply || strings.Join(ordinary.AttachmentKinds, ",") != "image,video,audio,file,location" {
		t.Fatalf("an ordinary chat = %+v", ordinary)
	}

	// A community's announcement group takes no replies, and the app never sends to it.
	group := types.NewJID("120363412345678990", types.GroupServer)
	createGroupRoom(t, fixture.runtime, fixture.chat.AccountID, group)
	key := networkid.PortalKey{ID: networkid.PortalID(group.String()), Receiver: networkid.UserLoginID(fixture.chat.AccountID)}
	portal, err := fixture.runtime.bridge.DB.Portal.GetByKey(ctx, key)
	if err != nil || portal == nil {
		t.Fatalf("group portal %v: %v", portal, err)
	}
	if read(chatRef{Network: "whatsapp", AccountID: fixture.chat.AccountID, ConversationID: group.String()}).CanSend != true {
		t.Fatal("an ordinary group cannot be sent to")
	}
	portal.Metadata.(*waid.PortalMetadata).CommunityAnnouncementGroup = true
	if err := fixture.runtime.bridge.DB.Portal.Update(ctx, portal); err != nil {
		t.Fatal(err)
	}
	announcement := read(chatRef{Network: "whatsapp", AccountID: fixture.chat.AccountID, ConversationID: group.String()})
	if announcement.CanSend || announcement.CanReply || len(announcement.AttachmentKinds) != 0 {
		t.Fatalf("an announcement group = %+v", announcement)
	}

	// A bot's chat is not an ordinary chat either.
	bot := types.NewJID("867051314767696", types.BotServer)
	createPortalRoom(t, fixture.runtime, fixture.chat.AccountID, bot.String())
	if got := read(chatRef{Network: "whatsapp", AccountID: fixture.chat.AccountID, ConversationID: bot.String()}); got.CanSend {
		t.Fatalf("a bot chat = %+v", got)
	}
}
