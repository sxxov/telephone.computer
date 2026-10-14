//go:build fakeconnector

package fakeconnector

import (
	"context"
	"fmt"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/event"
)

// ArrivalText is what an arrival says. It is fixed so a run can find the
// notification it posts.
const ArrivalText = "Are you free for a quick call?"

// Arrive delivers one new message from Aisha to every paired login, as
// WhatsApp delivers what it queued when a device that a push woke connects.
// It stands in for a source push in push feasibility runs (M0). Each arrival
// gets its own id from the clock, so a later arrival is never a duplicate,
// even after the app restarts.
func (network *Network) Arrive(ctx context.Context) error {
	for _, login := range network.bridge.GetAllCachedUserLogins() {
		source, ok := login.Client.(*client)
		if !ok {
			continue
		}
		if err := source.Replayed(ctx); err != nil {
			return err
		}
		if err := source.arrive(ctx, network.Now()); err != nil {
			return err
		}
	}
	return nil
}

func (source *client) arrive(ctx context.Context, stamp time.Time) error {
	item := script[1] // Aisha Rahman's direct chat
	key := networkid.PortalKey{ID: item.id, Receiver: source.login.ID}
	id := networkid.MessageID(fmt.Sprintf("%s:%s:3EB1%018X", item.id, senderJID(aisha, source.login.ID), uint64(stamp.UnixNano())))
	return source.queue(ctx, &simplevent.Message[string]{
		EventMeta: simplevent.EventMeta{
			Type: bridgev2.RemoteEventMessage, PortalKey: key, CreatePortal: true,
			Sender: source.sender(aisha), Timestamp: stamp.Truncate(time.Second),
		},
		ID:   id,
		Data: ArrivalText,
		ConvertMessageFunc: func(context.Context, *bridgev2.Portal, bridgev2.MatrixAPI, string) (*bridgev2.ConvertedMessage, error) {
			return &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{
				Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText, Body: ArrivalText},
			}}}, nil
		},
	})
}
