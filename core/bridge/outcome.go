package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"os"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// errUnnamedSend is a send the network took that bridgev2 named no part for: it does with outgoing_message_re_id set.
var errUnnamedSend = errors.New("bridgev2 named no part for a send the network took")

// sendOutcome records what became of a send from this device, as bridgev2's message status says. A send the network
// took takes the network's message and part ids, from the event id bridgev2 names its part by, the one this side
// generates for it (outgoing_message_re_id), and is sent. One it refused fails, for now or for good, with the reason's
// code alone (reasonOf): the status's message and error can quote the network's text. Either answer lets the send go
// from the outbox. One that reached no network, as its login was not logged in, waits for the login to connect, unless
// the login is signed out. Any other status changes nothing.
func sendOutcome(ctx context.Context, q *coredb.Queries, send eventRef, ms *bridgev2.MessageStatus,
	named id.EventID,
) (staged string, err error) {
	pending, waiting := store.InFlight()
	if ms.Status != event.MessageStatusSuccess && errors.Is(ms.InternalError, bridgev2.ErrNotLoggedIn) {
		// bridgev2 found the login not logged in and handed the send to no network: it waits for the login to
		// connect, still the outbox's (Connector.flush); unless the login is signed out, which no connection ends
		// (bridgev2's own wait for a login excludes the same states), so it fails as bridgev2 said.
		state, err := q.ChatAccountState(ctx, send.chat)
		if err != nil {
			return "", err
		}
		if !signedOut(status.BridgeStateEvent(state)) {
			return "", q.WaitSend(ctx, coredb.WaitSendParams{Waiting: waiting, Rowid: send.rowid, Pending: pending})
		}
	}
	var failed corev1.MessageStatus
	switch ms.Status {
	case event.MessageStatusSuccess:
		part, ok := eventOf(named)
		if !ok || part.kind != partEvent || part.chat != send.chat {
			return "", errUnnamedSend
		}
		if err := q.SentPart(ctx, coredb.SentPartParams{SourceID: sourceID(part.message), Part: part.part,
			Sent: corev1.MessageStatus_MESSAGE_STATUS_SENT, Rowid: send.rowid, ChatID: send.chat, Pending: pending,
			Waiting: waiting}); err != nil {
			return "", err
		}
		return release(ctx, q, send.rowid)
	case event.MessageStatusRetriable:
		failed = corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE
	case event.MessageStatusFail:
		failed = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT
	case event.MessageStatusPending:
		// The network has yet to answer.
		return "", nil
	default:
		return "", nil
	}
	if err := q.FailPart(ctx, coredb.FailPartParams{Status: failed, Failure: string(reasonOf(ms.ErrorReason)),
		Rowid: send.rowid, ChatID: send.chat, Pending: pending, Waiting: waiting}); err != nil {
		return "", err
	}
	return release(ctx, q, send.rowid)
}

// release lets a send go from the outbox (ReleaseSend) and takes its staged file's content URI out of its row, and
// returns the file's name in the media directory, or "" for none, for the caller to delete once the transaction has
// committed (Connector.unstage).
func release(ctx context.Context, q *coredb.Queries, rowid int64) (string, error) {
	media, err := q.SendMedia(ctx, rowid)
	if err != nil {
		return "", err
	}
	var staged string
	if media != "" {
		var c event.MessageEventContent
		if err := json.Unmarshal([]byte(media), &c); err != nil {
			return "", sensitive.NewErr(err)
		}
		staged, _ = fileOf(c.URL)
	}
	if err := q.UnnameSendFile(ctx, rowid); err != nil {
		return "", err
	}
	return staged, q.ReleaseSend(ctx, rowid)
}

// unstage deletes the staged file a send that left the outbox sent, by its name in the media directory, or nothing for
// "". A file left behind is logged: it stays until the user clears the directory.
func (c *Connector) unstage(ctx context.Context, staged string) {
	if staged == "" {
		return
	}
	root, err := os.OpenRoot(c.media)
	if err == nil {
		err = errors.Join(root.Remove(staged), root.Close())
	}
	if err != nil {
		c.log.ErrorContext(ctx, "a sent file was not deleted", logging.Attr.ErrClass(err))
	}
}

// signedOut is whether a login in a bridge state is signed out, which no connection ends: bridgev2's own wait for a
// login to connect excludes these states. A login that reported no state yet ("") is not. The switch names every state
// mautrix declares, so the exhaustive lint fails on one it adds until it is placed here.
func signedOut(state status.BridgeStateEvent) bool {
	switch state {
	case status.StateBadCredentials, status.StateLoggedOut, status.StateUnconfigured:
		return true
	case status.StateStarting, status.StateRunning, status.StateBridgeUnreachable, status.StateConnecting,
		status.StateBackfilling, status.StateConnected, status.StateTransientDisconnect, status.StateUnknownError:
		return false
	}
	return false
}

// reasonOf is why a send failed as its row keeps it: one of mautrix's reason codes, the closed set the apps know. A
// connector may set any string as the reason, which could quote the network's text, so any other is the generic
// code; so is none. The switch names every code mautrix declares, so the exhaustive lint fails on one it adds until it
// is listed here.
func reasonOf(reason event.MessageStatusReason) event.MessageStatusReason {
	switch reason {
	case event.MessageStatusGenericError, event.MessageStatusUnsupported, event.MessageStatusUndecryptable,
		event.MessageStatusTooOld, event.MessageStatusNetworkError, event.MessageStatusNoPermission,
		event.MessageStatusBridgeUnavailable:
		return reason
	default:
		return event.MessageStatusGenericError
	}
}
