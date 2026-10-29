package mobile

import (
	"context"
	"sync"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
)

// Chats are made while the import runs (C150), from the conversations stored so
// far, newest first. A conversation can reach the phone in more than one chunk
// (the bootstrap, then the recent history in time windows), and upstream hands
// a chat only what was stored when it was made: its backward backfill queue
// serves Beeper's server and is off here. So a few seconds after a burst of
// history notifications, each chat that already exists and has older messages
// stored since is completed from them, through upstream's own FetchMessages
// and the bridge's manual backfill, up to the chat's initial window.

// fillTimer holds the account's throttle: one fill for each burst of
// notifications.
type fillTimer struct {
	mu    sync.Mutex
	timer *time.Timer
}

// arm schedules run once, whatsAppHistoryFillSettle from now, unless a run is
// already scheduled.
func (fill *fillTimer) arm(run func()) {
	fill.mu.Lock()
	defer fill.mu.Unlock()
	if fill.timer != nil {
		return
	}
	fill.timer = time.AfterFunc(whatsAppHistoryFillSettle, func() {
		fill.mu.Lock()
		fill.timer = nil
		fill.mu.Unlock()
		run()
	})
}

// armHistoryFill is told of each history notification of the capture's account.
func (source *nativeWhatsAppConnector) armHistoryFill(capture whatsAppCapture) {
	capture.fill.arm(func() { source.fillEarlyChats(capture) })
}

// openCapture reports whether capture is still the account's current one and
// the source is open.
func (source *nativeWhatsAppConnector) openCapture(capture whatsAppCapture) bool {
	source.mu.RLock()
	defer source.mu.RUnlock()
	current, ok := source.captures[capture.accountID]
	return ok && current.version == capture.version && !source.historyClosed && source.historyCtx.Err() == nil
}

// storedChats are the chats that exist and have history messages stored, newest
// first.
func (source *nativeWhatsAppConnector) storedChats(ctx context.Context, capture whatsAppCapture) ([]types.JID, error) {
	rows, err := source.queueDB.QueryContext(ctx, `SELECT c.chat_jid FROM whatsapp_history_sync_conversation c
		WHERE c.bridge_id=?1 AND c.user_login_id=?2 AND c.synced_login_ts IS NOT NULL
		AND EXISTS (SELECT 1 FROM whatsapp_history_sync_message m WHERE m.bridge_id=c.bridge_id AND m.user_login_id=c.user_login_id AND m.chat_jid=c.chat_jid)
		ORDER BY c.last_message_timestamp DESC`, capture.bridgeID, capture.accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var chats []types.JID
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err != nil {
			return nil, err
		}
		if jid, err := types.ParseJID(text); err == nil {
			chats = append(chats, jid)
		}
	}
	return chats, rows.Err()
}

// fillEarlyChats completes the existing chats from the messages stored since
// they were made. A chat it cannot read is left for the next burst.
func (source *nativeWhatsAppConnector) fillEarlyChats(capture whatsAppCapture) {
	if !source.openCapture(capture) || source.queueDB == nil {
		return
	}
	ctx, cancel := context.WithTimeout(source.historyCtx, 2*time.Minute)
	defer cancel()
	client, ok := capture.login.Client.(*wa.WhatsAppClient)
	if !ok {
		return
	}
	chats, err := source.storedChats(ctx, capture)
	if err != nil {
		capture.guard.note("history.fill_unreadable", "read_failed")
		return
	}
	for _, jid := range chats {
		if ctx.Err() != nil || !source.openCapture(capture) {
			return
		}
		capture.guard.note("history.fill_chat", source.fillChat(ctx, client, capture.login, jid))
	}
}

// fillChat completes one chat and says what came of it, as a code for the log.
func (source *nativeWhatsAppConnector) fillChat(ctx context.Context, client *wa.WhatsAppClient, login *bridgev2.UserLogin, jid types.JID) string {
	key := networkid.PortalKey{ID: waid.MakePortalID(jid), Receiver: login.ID}
	portal, err := source.Bridge.GetExistingPortalByKey(ctx, key)
	if err != nil || portal == nil || portal.MXID == "" {
		return "no_chat"
	}
	have, err := source.Bridge.DB.Message.CountMessagesInPortal(ctx, key)
	room := whatsAppHistoryFillBudget - have
	if err != nil || room <= 0 {
		return "window_full"
	}
	oldest, err := source.Bridge.DB.Message.GetFirstPortalMessage(ctx, key)
	if err != nil || oldest == nil {
		return "no_anchor"
	}
	resp, err := client.FetchMessages(ctx, bridgev2.FetchMessagesParams{Portal: portal, Forward: false, AnchorMessage: oldest, Count: room})
	if err != nil {
		return "fetch_failed"
	}
	if resp == nil || len(resp.Messages) == 0 {
		return "nothing_older"
	}
	source.Bridge.WakeupBackfillQueue(&bridgev2.ManualBackfill{Source: login, Portal: portal, Data: resp})
	return "queued"
}
