package bridge

import (
	"context"
	"database/sql"
	"errors"

	"maunium.net/go/mautrix/bridgev2/networkid"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
)

// ErrRetryRefused is a Retry of a message that is not a send the user can retry (store.IsRetryable): one sent, one
// still on its way, one failed for good, one the network sent from elsewhere, and one kept from before its send
// was named by its command id or kept its staged file.
var ErrRetryRefused = errors.New("the message is not a send that can go again")

// RetryViaOutbox claims again the send whose row is rowid, which the network refused temporarily or whose hand-over
// was cut off, and hands it over as SendViaOutbox does a new one: under the command id it was first sent under, so the
// network sends it once whether or not it took the first attempt, with the staged file its row still names, and with
// no hand-over begun, so a cut-off retry is recovered as a first send is. Any other row fails with ErrRetryRefused,
// left as it was.
func (c *Connector) RetryViaOutbox(ctx context.Context, rowid int64) error {
	var login networkid.UserLoginID
	var status corev1.MessageStatus
	var chat int64
	c.workers.Lock()
	defer c.workers.Unlock()
	if err := c.write(ctx, "retry", func(q *coredb.Queries) error {
		part, err := q.ReadMessagePart(ctx, rowid)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrRetryRefused
		} else if err != nil {
			return err
		}
		chat = part.ChatID
		if status, login, err = c.decideOutboxClaimState(ctx, q, chat); err != nil {
			return err
		}
		failed, unknown := store.ReadRetryableStatuses()
		send, err := q.RetrySend(ctx, coredb.RetrySendParams{Status: status, Rowid: rowid, Failed: failed,
			Unknown: unknown})
		if errors.Is(err, sql.ErrNoRows) {
			return ErrRetryRefused
		} else if err != nil {
			return err
		}
		return q.ClaimSend(ctx, coredb.ClaimSendParams{CommandID: send.CommandID, ChatID: send.ChatID,
			MessageRowid: sql.NullInt64{Int64: rowid, Valid: true}, Kind: corev1.CommandKind_COMMAND_KIND_SEND,
			State: status})
	}); err != nil {
		return err
	}
	if pending, _ := store.ReadOutboxStatuses(); status == pending {
		c.startChatWorker(chat, login)
	}
	return nil
}
