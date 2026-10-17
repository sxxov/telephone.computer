package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"telephone.computer/connector-runtime/localmatrix"
)

// ReactionCount is how many people reacted to a message with one emoji, and
// whether the linked account is one of them.
type ReactionCount struct {
	Emoji string
	Count int64
	Mine  bool
}

// MessageReactions is one message's reactions, the most used emoji first.
type MessageReactions struct {
	MessageID string
	Reactions []ReactionCount
}

// ReactionsQuery reads the reactions of up to one page of a chat's messages.
type ReactionsQuery struct {
	Network    string
	ChatKey    string
	MessageIDs []string
}

// Reactions answers a query: only messages that have a reaction appear.
type Reactions struct {
	Found    bool
	Messages []MessageReactions
}

// ReadReactions reads the bridge's reaction rows for the named messages of one
// chat. A reaction by the linked account (the owner's double puppet) is marked
// `Mine`; the most used emoji of a message come first, and equal counts keep
// the order they were first used.
func ReadReactions(ctx context.Context, db *sql.DB, query ReactionsQuery) (Reactions, error) {
	if len(query.MessageIDs) == 0 {
		return Reactions{}, ErrInvalidQuery
	}
	var found Reactions
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, ok, err := readChat(ctx, txn, query.Network, query.ChatKey)
		if err != nil || !ok {
			return err
		}
		found.Found = true
		args := []any{string(localmatrix.OwnerID), string(localmatrix.BridgeID(query.Network)), chat.portalID, chat.receiverID}
		for _, id := range query.MessageIDs {
			args = append(args, id)
		}
		rows, err := txn.QueryContext(ctx, `SELECT message_id, emoji, COUNT(*), MAX(sender_mxid = ?), MIN(timestamp)
			FROM reaction WHERE bridge_id = ? AND room_id = ? AND room_receiver = ?
				AND message_id IN (?`+strings.Repeat(", ?", len(query.MessageIDs)-1)+`)
			GROUP BY message_id, emoji ORDER BY message_id, COUNT(*) DESC, MIN(timestamp), emoji`, args...)
		if err != nil {
			return fmt.Errorf("read chat reactions: %w", err)
		}
		found.Messages, err = scanReactions(rows)
		return err
	})
	return found, err
}

func scanReactions(rows *sql.Rows) ([]MessageReactions, error) {
	var messages []MessageReactions
	for rows.Next() {
		var messageID string
		var count ReactionCount
		var first int64
		if err := rows.Scan(&messageID, &count.Emoji, &count.Count, &count.Mine, &first); err != nil {
			return nil, errors.Join(fmt.Errorf("scan chat reaction: %w", err), rows.Close())
		}
		if last := len(messages) - 1; last >= 0 && messages[last].MessageID == messageID {
			messages[last].Reactions = append(messages[last].Reactions, count)
		} else {
			messages = append(messages, MessageReactions{MessageID: messageID, Reactions: []ReactionCount{count}})
		}
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return nil, fmt.Errorf("read chat reactions: %w", err)
	}
	return messages, nil
}
