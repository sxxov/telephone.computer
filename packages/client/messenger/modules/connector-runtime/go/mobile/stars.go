package mobile

import (
	"context"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

// Stars (M14) are WhatsApp's own: the connector does not carry them, so they
// are read and written with whatsmeow's app state, as the account's phone does.
// A star set elsewhere arrives as an events.Star and is kept (recordStar); the
// account's own star in the app is an app-state patch the source must take
// before it is kept here. Both need a key to write app state with, which the
// primary phone shares once the account is paired, so stars are offered only
// when the account holds one (chatFacts.appState).

// whatsAppPortalIDs are the portal ids a WhatsApp chat can have in the
// bridge: the number-based direct chat has a hidden-id twin once one is known.
func (source *nativeWhatsAppConnector) whatsAppPortalIDs(ctx context.Context, accountID string, chat types.JID) []string {
	chat = chat.ToNonAD()
	ids := []string{string(waid.MakePortalID(chat))}
	if chat.Server != types.DefaultUserServer {
		return ids
	}
	source.mu.RLock()
	capture, ok := source.captures[accountID]
	source.mu.RUnlock()
	if !ok || capture.inner == nil || capture.inner.Store == nil || capture.inner.Store.LIDs == nil {
		return ids
	}
	if hidden, err := capture.inner.Store.LIDs.GetLIDForPN(ctx, chat); err == nil && !hidden.IsEmpty() {
		ids = append(ids, string(waid.MakePortalID(hidden.ToNonAD())))
	}
	return ids
}

// recordStar keeps a star or unstar the source reported for one message, if
// the message is on this phone. A message the phone lacks is not kept: the
// star would have nothing to show.
func (source *nativeWhatsAppConnector) recordStar(accountID string, evt *events.Star) {
	store := source.historyStore
	if store == nil || source.historyCtx == nil || source.historyCtx.Err() != nil {
		return
	}
	ctx, cancel := context.WithTimeout(source.historyCtx, whatsAppHistoryCallbackLimit)
	defer cancel()
	at := evt.Timestamp
	if at.IsZero() {
		at = time.Now()
	}
	portals := source.whatsAppPortalIDs(ctx, accountID, evt.ChatJID)
	if _, err := store.SetStarByRawID(ctx, "whatsapp", accountID, portals, evt.MessageID, evt.Action.GetStarred(), at); err != nil {
		mediaLog("whatsapp")("star.record", map[string]any{"status": "error"})
	}
}

// nativeStarMessage stars or unstars a message on WhatsApp and keeps the
// answer. The patch is addressed by the message's own chat and sender, as
// whatsmeow's BuildStar addresses it.
func (runtime *Runtime) nativeStarMessage(request starMessageRequest) (starMessageResponse, error) {
	chat := chatRef{Network: request.Network, AccountID: request.AccountID, ConversationID: request.ConversationID}
	err := runtime.runSourceAction(request.ConnectionID, request.Generation, chat, "star", true,
		func(ctx context.Context, target actionTarget) error {
			if target.capture == nil || !appStateReady(ctx, target.login) {
				return refused("the source takes no stars from this phone")
			}
			message, err := runtime.store.ReadMessageTarget(ctx, runtime.bridge.DB, chat.Network, chat.AccountID, chat.ConversationID, request.MessageID, request.PartID)
			if err != nil {
				return err
			}
			if message == nil {
				return refused("the message is not on this phone or was removed")
			}
			parsed, err := waid.ParseMessageID(message.ID)
			if err != nil {
				return refused("the message has no source id")
			}
			client, ok := target.capture.login.Client.(*wa.WhatsAppClient)
			if !ok {
				return refused("the source takes no stars from this phone")
			}
			patch := appstate.BuildStar(parsed.Chat, parsed.Sender, parsed.ID, client.IsOwnJID(parsed.Sender), request.Starred)
			if err := sourceRefusal(target.capture.inner.SendAppState(ctx, patch)); err != nil {
				return err
			}
			_, err = runtime.store.SetStar(ctx, chat.Network, chat.AccountID, chat.ConversationID, string(message.ID), request.Starred, time.Now())
			return err
		})
	outcome, err := actionOutcome(err)
	return starMessageResponse{Outcome: outcome}, err
}
