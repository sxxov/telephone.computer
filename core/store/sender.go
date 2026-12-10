package store

import (
	"context"
	"encoding/json"

	coredb "telephone.computer/core/store/gen"
)

// listSenderNames gives each held sender's display name on the chat's network so callers can keep their own row order.
func listSenderNames(ctx context.Context, q *coredb.Queries, chatID int64, senders []string) (map[string]string, error) {
	ids, err := json.Marshal(senders)
	if err != nil {
		return nil, err
	}
	names, err := q.ListSenderNames(ctx, coredb.ListSenderNamesParams{ChatID: chatID, Ids: string(ids)})
	if err != nil {
		return nil, err
	}
	bySender := make(map[string]string, len(names))
	for _, name := range names {
		bySender[name.ID] = name.DisplayName
	}
	return bySender, nil
}
