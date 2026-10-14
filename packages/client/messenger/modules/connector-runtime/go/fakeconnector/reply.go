//go:build fakeconnector

package fakeconnector

import (
	"context"
	"errors"
	"strings"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"
)

// A sent text containing ReplyTag makes the fake source answer it (plan064
// M4b): about ReplyDelay later, the chat's first other member sends
// ReplyText in the same chat on the open connection. That is a message
// arriving with no push, for the live notification pass. Texts without the
// tag change nothing, so the end-to-end flows are unaffected.
const (
	ReplyTag  = "#reply"
	ReplyText = "Got it, I will reply properly tonight"
	// ReplyDelay leaves a UI flow time to put the app in the background.
	ReplyDelay = time.Second
	// replyTimeout bounds queueing the reply into the bridge.
	replyTimeout = 10 * time.Second
)

// replyLater answers a tagged send after ReplyDelay, on the login that sent it.
func (network *Network) replyLater(sent Delivered) {
	<-network.ReplyAfter(ReplyDelay)
	err := network.reply(sent)
	if network.Replied != nil {
		network.Replied(err)
	}
}

func (network *Network) reply(sent Delivered) error {
	item, ok := scriptChat(networkid.PortalID(sent.ConversationID))
	if !ok || len(item.people) == 0 {
		return errors.New("the fake source has no such chat")
	}
	login := network.bridge.GetCachedUserLoginByID(networkid.UserLoginID(sent.AccountID))
	if login == nil {
		return errors.New("the sending login is gone")
	}
	source, ok := login.Client.(*client)
	if !ok {
		return errors.New("the sending login is not the fake source")
	}
	ctx, cancel := context.WithTimeout(context.Background(), replyTimeout)
	defer cancel()
	return source.incoming(ctx, item, item.people[0], ReplyText, "3EB2", network.Now())
}

func tagged(text string) bool {
	return strings.Contains(text, ReplyTag)
}
