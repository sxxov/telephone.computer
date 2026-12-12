package bridge

import (
	"context"
	"database/sql"
	"errors"

	"maunium.net/go/mautrix/event"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
)

// ErrDeleteWhileSending is a delete for me of a send the outbox still holds, pending or waiting for its network:
// erasing its row would not stop the send, and the network's answer would find no row to name it.
var ErrDeleteWhileSending = errors.New("the outbox still holds the send")

// DeleteForMe erases a message on this phone alone and sends nothing: bridgev2 has no event that tells a network of a
// delete for me, so the network and the user's other devices keep the message. A message the network holds goes as
// one deleted for me on the primary phone does: every part of it, with its reactions and the replies' copies of it.
// So does one deleted for everyone, whose placeholder WhatsApp lets the user delete for me too. A send the network
// never took, failed or lost with the process, goes by its rowid, with the staged file it still names once the erase
// commits; one the outbox holds is left as it is, with ErrDeleteWhileSending.
func (c *Connector) DeleteForMe(ctx context.Context, part store.MessagePart) error {
	if part.Message == "" {
		return c.commitThenDeleteStaged(ctx, c.erase, "delete for me", func(q *coredb.Queries) ([]string, error) {
			return deleteUnsentPart(ctx, q, part.Rowid)
		})
	}
	return c.erase(ctx, "delete for me", func(q *coredb.Queries) error {
		parts, err := q.ListMessageParts(ctx, coredb.ListMessagePartsParams{ChatID: part.Chat,
			SourceID: formatSourceID(part.Message)})
		if err != nil {
			return err
		}
		if len(parts) == 0 {
			return store.ErrNoMessage
		}
		redaction := &event.RedactionEventContent{DontRenderPlaceholder: true}
		for _, each := range parts {
			target := eventIDRef{kind: partIDKind, chat: part.Chat, message: part.Message, part: each}
			if err := writeRedaction(ctx, q, target, redaction, nil); err != nil {
				return err
			}
		}
		// bridgev2 still holds the message, so a reaction queued to it would reach the network.
		return q.DeleteMessageReactionCommands(ctx, coredb.DeleteMessageReactionCommandsParams{ChatID: part.Chat,
			React: corev1.CommandKind_COMMAND_KIND_REACT, Unreact: corev1.CommandKind_COMMAND_KIND_UNREACT,
			SourceID: part.Message})
	})
}

// deleteUnsentPart deletes the row of a send the network never took, and returns the name of the staged file it still
// names, if any, for the caller to delete once the erase commits.
func deleteUnsentPart(ctx context.Context, q *coredb.Queries, rowid int64) ([]string, error) {
	staged, err := readStagedName(ctx, q, rowid)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, store.ErrNoMessage
	} else if err != nil {
		return nil, err
	}
	pending, waiting := store.ReadOutboxStatuses()
	deleted, err := q.DeleteUnsentMessage(ctx, coredb.DeleteUnsentMessageParams{Rowid: rowid, Pending: pending,
		Waiting: waiting})
	if err != nil {
		return nil, err
	} else if deleted == 0 {
		return nil, ErrDeleteWhileSending
	}
	return []string{staged}, nil
}
