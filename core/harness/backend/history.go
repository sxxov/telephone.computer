package backend

import (
	"context"
	"database/sql"
	"strconv"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// SeedHistory writes an account, the chat keyed ChatKey, and one message from sender sent at each of at, M1 first,
// which are history to the chat's first plan. The account's own id is unset, as the core leaves it until its bridge
// records one, so the window names none (core/sync's tests cover one that does).
func SeedHistory(sender string, at ...time.Time) func(*coredb.Queries) error {
	return func(q *coredb.Queries) error {
		ctx := context.Background()
		account, err := q.ReadAccount(ctx, coredb.ReadAccountParams{Network: "testnet", LoginID: "l"})
		if err != nil {
			return err
		}
		chat, err := q.UpsertChat(ctx, coredb.UpsertChatParams{Key: ChatKey, AccountID: account, Capabilities: "{}"})
		if err != nil {
			return err
		}
		for i, sent := range at {
			if _, err := q.InsertMessage(ctx, coredb.InsertMessageParams{ChatID: chat, Sender: sender, Text: "hi",
				SourceID: sql.NullString{String: "M" + strconv.Itoa(i+1), Valid: true}, SortTs: sent.UnixMilli(),
				Status: corev1.MessageStatus_MESSAGE_STATUS_DELIVERED, Kind: corev1.RowKind_ROW_KIND_MESSAGE}); err != nil {
				return err
			}
		}
		return nil
	}
}
