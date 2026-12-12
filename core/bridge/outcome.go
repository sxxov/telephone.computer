package bridge

import (
	"context"
	"database/sql"
	"errors"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/logging"
)

// errUnnamedSend is a send the network took that bridgev2 named no part for: it does with outgoing_message_re_id set.
var errUnnamedSend = errors.New("bridgev2 named no part for a send the network took")

// writeCommandOutcome writes what bridgev2's status ms says became of the outbox's command, and returns how its
// hand-over ended for the chat's worker. A command the outbox no longer holds, as its chat was erased, takes nothing.
func (c *Connector) writeCommandOutcome(ctx context.Context, command id.EventID, ms *bridgev2.MessageStatus,
	named id.EventID,
) workerSendResult {
	var found coredb.FindCommandRow
	err := c.store.Read(ctx, func(q *coredb.Queries) (err error) {
		found, err = q.FindCommand(ctx, string(command))
		return err
	})
	if errors.Is(err, sql.ErrNoRows) {
		return workerSendSettled
	}
	result := workerSendSettled
	if err == nil && found.Kind == corev1.CommandKind_COMMAND_KIND_SEND {
		err = c.commitThenDeleteStaged(ctx, c.write, "send status", func(q *coredb.Queries) ([]string, error) {
			staged, waits, err := writeSendOutcome(ctx, q, command, ms, named)
			if waits {
				result = workerSendWaiting
			}
			return []string{staged}, err
		})
	} else if err == nil {
		// Taking a reaction back deletes its row, which an erase leaves in no WAL.
		commit := c.write
		if found.Kind == corev1.CommandKind_COMMAND_KIND_UNREACT {
			commit = c.erase
		}
		err = commit(ctx, "reaction status", func(q *coredb.Queries) error {
			waits, err := writeReactionOutcome(ctx, q, string(command), found, ms, named)
			if waits {
				result = workerSendWaiting
			}
			return err
		})
	}
	if err != nil {
		c.log.ErrorContext(ctx, "a command's outcome was not recorded", logging.Attr.LogErrClass(err))
		return workerSendUnrecorded
	}
	return result
}

// writeSendOutcome records what became of the send from this device whose row's command id is sendID, as bridgev2's
// message status says; a row the user's erase of its chat removed takes nothing. A send the network took takes the
// network's message and part ids, from the event id bridgev2 names its part by, the one this side generates for it
// (outgoing_message_re_id), and is sent. One it refused fails, temporarily or for good, with the reason's code alone
// (sanitizeReason): the status's message and error can quote the network's text. Either answer lets the send go from
// the outbox. A send sent or failed for good returns the name of its staged file, or "", to delete once the write
// commits; one failed temporarily keeps its file, named by its row, for the user's Retry (RetryViaOutbox). One that
// reached no network, as its login was not logged in, waits for the login to connect, unless the login is signed out:
// writeSendOutcome then reports that it waits. Any other status changes nothing.
func writeSendOutcome(ctx context.Context, q *coredb.Queries, sendID id.EventID, ms *bridgev2.MessageStatus,
	named id.EventID,
) (staged string, waits bool, err error) {
	send, err := q.FindSendByCommandID(ctx, string(sendID))
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	} else if err != nil {
		return "", false, err
	}
	pending, waiting := store.ReadOutboxStatuses()
	if waits, err := decideOutcomeWaitsForLogin(ctx, q, send.ChatID, ms); err != nil || waits {
		if err == nil {
			err = q.WaitSend(ctx, coredb.WaitSendParams{Waiting: waiting, Rowid: send.Rowid, Pending: pending})
		}
		return "", waits, err
	}
	var failed corev1.MessageStatus
	switch ms.Status {
	case event.MessageStatusSuccess:
		part, ok := parseEventID(named)
		if !ok || part.kind != partIDKind || part.chat != send.ChatID {
			return "", false, errUnnamedSend
		}
		if err := q.MarkPartSent(ctx, coredb.MarkPartSentParams{SourceID: formatSourceID(part.message), Part: part.part,
			Sent: corev1.MessageStatus_MESSAGE_STATUS_SENT, Rowid: send.Rowid, ChatID: send.ChatID, Pending: pending,
			Waiting: waiting}); err != nil {
			return "", false, err
		}
		staged, err := releaseFromOutbox(ctx, q, send.Rowid)
		return staged, false, err
	case event.MessageStatusRetriable:
		failed = corev1.MessageStatus_MESSAGE_STATUS_FAILED_RETRYABLE
	case event.MessageStatusFail:
		failed = corev1.MessageStatus_MESSAGE_STATUS_FAILED_PERMANENT
	case event.MessageStatusPending:
		return "", false, nil
	default:
		return "", false, nil
	}
	if err := q.FailPart(ctx, coredb.FailPartParams{Status: failed, Failure: string(sanitizeReason(ms.ErrorReason)),
		Rowid: send.Rowid, ChatID: send.ChatID, Pending: pending, Waiting: waiting}); err != nil {
		return "", false, err
	}
	if store.IsRetryable(failed) {
		return "", false, q.ReleaseSend(ctx, send.Rowid)
	}
	staged, err = releaseFromOutbox(ctx, q, send.Rowid)
	return staged, false, err
}

// decideOutcomeWaitsForLogin reports whether a command to chat that bridgev2 answered with ms waits for its login to
// connect: bridgev2 found the login not logged in and handed the command to no network. A login signed out is not
// waited for, as no connection ends that (bridgev2's own wait for a login excludes the same states), so its command
// fails as bridgev2 said.
func decideOutcomeWaitsForLogin(ctx context.Context, q *coredb.Queries, chat int64, ms *bridgev2.MessageStatus) (
	bool, error,
) {
	if ms.Status == event.MessageStatusSuccess || !errors.Is(ms.InternalError, bridgev2.ErrNotLoggedIn) {
		return false, nil
	}
	account, err := q.ReadChatAccount(ctx, chat)
	if err != nil {
		return false, err
	}
	return !isSignedOut(status.BridgeStateEvent(account.State)), nil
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
