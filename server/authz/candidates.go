package authz

import (
	"context"
	"database/sql"

	authzdb "telephone.computer/server/authz/internal/gen"
)

// ListCandidates returns every chat the members of space assigned to it, each as the Resource Check is asked of: one by
// one, or each they registered while their Select All is on (C55). It decides nothing. Space search asks
// Check(ReadMemories) of each, in the same transaction, before it opens the chat's owner's tenant file (RFC §7.6).
func ListCandidates(ctx context.Context, tx *sql.Tx, space string) ([]Resource, error) {
	rows, err := authzdb.New(tx).ListCandidates(ctx, space)
	if err != nil {
		return nil, err
	}
	out := make([]Resource, len(rows))
	for i, row := range rows {
		out[i] = Resource{Space: space, Owner: row.OwnerID, Chat: row.ChatKey}
	}
	return out, nil
}
