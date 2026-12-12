package bridge

import (
	"context"
	"time"

	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
)

// typingInterval is how long one composing state stands for the chat before it is said again. A contact's app drops
// the indicator a little after the last composing it heard (mautrix-whatsapp ends a contact's own at 15 s), so a user
// still typing refreshes it below that. It is the network's timeout and no pace: nothing delays a stop, and a start
// after a stop goes at once.
const typingInterval = 10 * time.Second

// userTyping is what a chat's typing of the user has come to: what the user last asked for (want), whether bridgev2
// holds the user as typing in the chat (sent), and whether the composing it holds has lapsed and is to be said
// again (renew). bridgev2 tells the network only a change in who types, so a renewal goes as a stop and a start, as a
// Matrix homeserver ends a typing that timed out.
type userTyping struct {
	want    bool
	sent    bool
	renew   bool
	since   time.Time
	running bool
}

// SendUserTyping tells the chat's network the user is typing, or has stopped, at a time. Typing is never queued and never
// written: a user whose login is not connected, or whose state already says what is asked, changes nothing, and a
// composing the network has heard within typingInterval is not said again. It returns once the state is noted. The
// hand-over runs off the caller, one at a time per chat and in the order asked, since bridgev2 handles a chat's events
// in turn and a typing behind a long upload would hold the caller until the upload ended; only the newest ask counts.
func (c *Connector) SendUserTyping(ctx context.Context, chat int64, typing bool, at time.Time) error {
	var login networkid.UserLoginID
	err := c.store.Read(ctx, func(q *coredb.Queries) error {
		account, err := q.ReadChatAccount(ctx, chat)
		login = networkid.UserLoginID(account.LoginID)
		return err
	})
	if err != nil {
		return err
	}
	c.workers.Lock()
	defer c.workers.Unlock()
	if c.workers.closed || !c.holds.isConnected(login) {
		return nil
	}
	state := c.workers.typists[chat]
	if state == nil {
		state = &userTyping{}
		c.workers.typists[chat] = state
	}
	switch {
	case typing && state.want && at.Sub(state.since) < typingInterval:
		return nil
	case typing:
		state.want, state.renew, state.since = true, state.sent, at
	case state.want || state.sent:
		state.want, state.renew = false, false
	default:
		return nil
	}
	if !state.running {
		state.running = true
		c.workers.running.Go(func() { c.sendTyping(c.bridge.BackgroundCtx, chat) })
	}
	return nil
}

// sendTyping hands a chat's typing over until what bridgev2 holds is what the user last asked for, then leaves the
// chat's typists. A hand-over bridgev2 refuses ends it with nothing held, so the next ask starts from the beginning.
func (c *Connector) sendTyping(ctx context.Context, chat int64) {
	for {
		users, ok := c.takeTypingStep(chat)
		if !ok {
			return
		}
		err := c.queueOutbox(ctx, "typing", &event.Event{Type: event.EphemeralEventTyping, RoomID: formatChatRoomID(chat),
			Content: event.Content{Parsed: &event.TypingEventContent{UserIDs: users}},
			Mautrix: event.MautrixInfo{EventSource: event.SourceEphemeral}})
		if err != nil {
			c.log.ErrorContext(ctx, "typing was not handed over", logging.Attr.LogErrClass(err))
			c.workers.Lock()
			state := c.workers.typists[chat]
			state.want, state.sent, state.renew, state.running = false, false, false, false
			c.workers.Unlock()
			return
		}
	}
}

// takeTypingStep picks what to hand over next, the users bridgev2 is to hold as typing in the chat, and notes it as
// held. It returns false, having left the chat's typists, once the user's last ask is held or the outbox is closed.
func (c *Connector) takeTypingStep(chat int64) ([]id.UserID, bool) {
	c.workers.Lock()
	defer c.workers.Unlock()
	state := c.workers.typists[chat]
	switch {
	case c.workers.closed:
	case state.sent && (!state.want || state.renew):
		state.sent, state.renew = false, false
		return []id.UserID{}, true
	case state.want && !state.sent:
		state.sent = true
		return []id.UserID{UserID}, true
	}
	state.running = false
	return nil, false
}
