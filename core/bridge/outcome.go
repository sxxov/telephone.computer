package bridge

import (
	"context"
	"database/sql"
	"errors"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
)

// errUnnamedSend is a send the network took that bridgev2 named no part for: it does with outgoing_message_re_id set.
var errUnnamedSend = errors.New("bridgev2 named no part for a send the network took")

// writeSendOutcome records what became of the send from this device whose row's command id is command, as bridgev2's
// message status says; a row the user's erase of its chat removed takes nothing. A send the
// network took takes the network's message and part ids, from the event id bridgev2 names its part by, the one this
// side generates for it (outgoing_message_re_id), and is sent. One it refused fails, temporarily or for good, with the
// reason's code alone (sanitizeReason): the status's message and error can quote the network's text. Either answer lets
// the send go from the outbox, and it returns the name of the send's staged file, or "", to delete once the write
// commits. One that reached no network, as its login was not logged in, waits for the login to connect, unless the
// login is signed out: writeSendOutcome then returns the login it waits for. Any other status changes nothing.
func writeSendOutcome(ctx context.Context, q *coredb.Queries, command id.EventID, ms *bridgev2.MessageStatus,
	named id.EventID,
) (staged string, waits networkid.UserLoginID, err error) {
	send, err := q.FindSendByCommandID(ctx, sql.NullString{String: string(command), Valid: true})
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil
	} else if err != nil {
		return "", "", err
	}
	pending, waiting := store.ReadOutboxStatuses()
	if ms.Status != event.MessageStatusSuccess && errors.Is(ms.InternalError, bridgev2.ErrNotLoggedIn) {
		// bridgev2 found the login not logged in and handed the send to no network: it waits for the login to
		// connect, still the outbox's (Connector.flushWaitingSends); unless the login is signed out, which no connection ends
		// (bridgev2's own wait for a login excludes the same states), so it fails as bridgev2 said.
		account, err := q.ReadChatAccount(ctx, send.ChatID)
		if err != nil {
			return "", "", err
		}
		if !isSignedOut(status.BridgeStateEvent(account.State)) {
			err := q.WaitSend(ctx, coredb.WaitSendParams{Waiting: waiting, Rowid: send.Rowid, Pending: pending})
			return "", networkid.UserLoginID(account.LoginID), err
		}
	}
	var failed corev1.MessageStatus
	switch ms.Status {
	case event.MessageStatusSuccess:
		part, ok := parseEventID(named)
		if !ok || part.kind != partIDKind || part.chat != send.ChatID {
			return "", "", errUnnamedSend
		}
		if err := q.MarkPartSent(ctx, coredb.MarkPartSentParams{SourceID: formatSourceID(part.message), Part: part.part,
			Sent: corev1.MessageStatus_MESSAGE_STATUS_SENT, Rowid: send.Rowid, ChatID: send.ChatID, Pending: pending,
			Waiting: waiting}); err != nil {
			return "", "", err
		}
		staged, err := releaseFromOutbox(ctx, q, send.Rowid)
		return staged, "", err
	case event.MessageStatusRetriable:
		failed = corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE
	case event.MessageStatusFail:
		failed = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT
	case event.MessageStatusPending:
		// The network has yet to answer.
		return "", "", nil
	default:
		return "", "", nil
	}
	if err := q.FailPart(ctx, coredb.FailPartParams{Status: failed, Failure: string(sanitizeReason(ms.ErrorReason)),
		Rowid: send.Rowid, ChatID: send.ChatID, Pending: pending, Waiting: waiting}); err != nil {
		return "", "", err
	}
	staged, err = releaseFromOutbox(ctx, q, send.Rowid)
	return staged, "", err
}

// sanitizeReason returns why a send failed as its row keeps it: one of mautrix's reason codes, the closed set the apps
// know. A connector may set any string as the reason, which could quote the network's text, so any other is the generic
// code; so is none. The switch names every code mautrix declares, so the exhaustive lint fails on one it adds until it
// is listed here.
func sanitizeReason(reason event.MessageStatusReason) event.MessageStatusReason {
	switch reason {
	case event.MessageStatusGenericError, event.MessageStatusUnsupported, event.MessageStatusUndecryptable,
		event.MessageStatusTooOld, event.MessageStatusNetworkError, event.MessageStatusNoPermission,
		event.MessageStatusBridgeUnavailable:
		return reason
	default:
		return event.MessageStatusGenericError
	}
}
