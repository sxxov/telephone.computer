//go:build fakeconnector

package fakeconnector

import (
	"context"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
)

// A sent text containing a tag makes the fake source act on its chat (plan064
// M4b), about ReplyDelay later, on the open connection with no push:
//   - ReplyTag: the chat's first other member sends ReplyText in it, a
//     message arriving for the live notification pass;
//   - MuteTag: the source mutes the chat for MuteFor, as WhatsApp syncs a
//     mute from the owner's other device;
//   - LogoutTag: the source logs this account out.
//
// A number right after the tag (#reply10) sets the delay in seconds, for a
// run that needs the app away from the screen first. Texts without a tag
// change nothing, so the end-to-end flows are unaffected.
const (
	ReplyTag  = "#reply"
	MuteTag   = "#mute"
	LogoutTag = "#logout"
	ReplyText = "Got it, I will reply properly tonight"
	// ReplyDelay leaves a UI flow time to put the app in the background.
	ReplyDelay = time.Second
	// MuteFor is how long a muted chat stays muted.
	MuteFor = 24 * time.Hour
	// replyTimeout bounds queueing an answer into the bridge.
	replyTimeout = 10 * time.Second
)

// replyLater answers a tagged send after ReplyDelay, on the login that sent it.
func (network *Network) replyLater(sent Delivered) {
	<-network.ReplyAfter(tagDelay(sent.Text))
	err := network.answer(sent)
	if network.Replied != nil {
		network.Replied(err)
	}
}

// answer does what the send's tag asks; a text with several tags is logged
// out before it is muted before it is replied to.
func (network *Network) answer(sent Delivered) error {
	login := network.bridge.GetCachedUserLoginByID(networkid.UserLoginID(sent.AccountID))
	if login == nil {
		return errors.New("the sending login is gone")
	}
	source, ok := login.Client.(*client)
	if !ok {
		return errors.New("the sending login is not the fake source")
	}
	item, ok := scriptChat(networkid.PortalID(sent.ConversationID))
	if !ok || len(item.people) == 0 {
		return errors.New("the fake source has no such chat")
	}
	ctx, cancel := context.WithTimeout(context.Background(), replyTimeout)
	defer cancel()
	switch {
	case strings.Contains(sent.Text, LogoutTag):
		login.Logout(ctx)
		return nil
	case strings.Contains(sent.Text, MuteTag):
		until := network.Now().Add(MuteFor)
		return source.queue(ctx, &simplevent.ChatInfoChange{
			EventMeta: simplevent.EventMeta{
				Type: bridgev2.RemoteEventChatInfoChange, Timestamp: network.Now(),
				PortalKey: networkid.PortalKey{ID: item.id, Receiver: login.ID}, Sender: source.sender(person{}),
			},
			ChatInfoChange: &bridgev2.ChatInfoChange{ChatInfo: &bridgev2.ChatInfo{
				UserLocal: &bridgev2.UserLocalPortalInfo{MutedUntil: &until},
			}},
		})
	}
	return source.incoming(ctx, item, item.people[0], ReplyText, "3EB2", network.Now())
}

var delayedTag = regexp.MustCompile(`#(?:reply|mute|logout)([0-9]{1,3})`)

// tagDelay is how long after the send the tag acts: its own seconds, else ReplyDelay.
func tagDelay(text string) time.Duration {
	if found := delayedTag.FindStringSubmatch(text); found != nil {
		if seconds, err := strconv.Atoi(found[1]); err == nil {
			return time.Duration(seconds) * time.Second
		}
	}
	return ReplyDelay
}

func tagged(text string) bool {
	return strings.Contains(text, ReplyTag) || strings.Contains(text, MuteTag) || strings.Contains(text, LogoutTag)
}
