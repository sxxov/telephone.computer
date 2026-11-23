package whatsapp

import (
	"context"
	"fmt"
	"time"

	"go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/bridge"
	"telephone.computer/core/networks/whatsapp/config"
)

// onDemandWait is how long mautrix-whatsapp holds back another on-demand history request for a chat while one may
// still be answered (its onDemandHistorySyncRequestTimeout).
const onDemandWait = time.Hour

// history is what WhatsApp tells of a chat's history (RFC §5.3, §6.4). A full sync's step outlasts mautrix-whatsapp's
// wait before it asks the phone again, and the backfill queue's longest pass before it takes the backfill.
var history = bridge.History{Pending: pending,
	Step: onDemandWait + config.QueueBatchDelay*time.Second + bridgev2.BackfillQueueMaxEmptyBackoff}

// pending is what the phone has handed over of portal's chat that bridgev2 has not backfilled: the messages
// mautrix-whatsapp keeps from the phone's history chunks until the backfill queue takes them, those sent before before,
// and whether the phone says it keeps older ones still, as mautrix-whatsapp's FetchMessages reads the chunk's
// conversation. WhatsApp gives no count of a chat's messages.
func pending(ctx context.Context, login *bridgev2.UserLogin, portal *bridgev2.Portal, before time.Time) (int, bool,
	error) {
	client, ok := login.Client.(*connector.WhatsAppClient)
	if !ok {
		return 0, false, fmt.Errorf("history: the login's client is a %T", login.Client)
	}
	chat, err := waid.ParsePortalID(portal.ID)
	if err != nil {
		return 0, false, err
	}
	var end *time.Time
	if !before.IsZero() {
		end = &before
	}
	messages, err := client.Main.DB.Message.GetBetween(ctx, login.ID, chat, nil, end, 0)
	if err != nil {
		return 0, false, err
	}
	conv, err := client.Main.DB.Conversation.Get(ctx, login.ID, chat)
	if err != nil {
		return 0, false, err
	}
	more := conv != nil && conv.EndOfHistoryTransferType != nil &&
		*conv.EndOfHistoryTransferType == waHistorySync.Conversation_COMPLETE_BUT_MORE_MESSAGES_REMAIN_ON_PRIMARY
	return len(messages), more, nil
}
