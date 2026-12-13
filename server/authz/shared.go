package authz

import (
	"context"
	"database/sql"
	"slices"
	"time"

	authzdb "telephone.computer/server/authz/internal/gen"
)

// FilterSharedChats returns those of chats, by owner, whose memories space shares with actor now, reading through tx,
// the transaction that acts on the decision: ReadMemories' rule (decideFunded), decided for every chat at once at one
// read of the clock. The actor is a member while space is paid for, and each chat's owner assigned it there, one by one
// or by Select All. It reads the funding of the actor and of each distinct owner once, so its cost grows with the
// owners asked about, not their chats. An actor shared nothing gets an empty map, not a refusal: Space search refuses
// it. Space search and the suggestion cache both decide through it, so they never disagree.
func FilterSharedChats(ctx context.Context, tx *sql.Tx, actor, space string, chats map[string][]string) (
	map[string][]string, error,
) {
	shared, _, err := decideShared(ctx, authzdb.New(tx), actor, space, chats, time.Now())
	return shared, err
}

// CheckSharedChats reports whether space shares every one of chats, by owner, with actor now, reading through tx, the
// transaction that acts on the decision: FilterSharedChats' decision, which with no chats still needs actor to be a
// member while space is paid for. A suggestion's row is read or written only while it holds for every chat the row's
// options came from (RFC §7.6).
func CheckSharedChats(ctx context.Context, tx *sql.Tx, actor, space string, chats map[string][]string) (bool, error) {
	shared, member, err := decideShared(ctx, authzdb.New(tx), actor, space, chats, time.Now())
	if err != nil || !member {
		return false, err
	}
	for owner, keys := range chats {
		for _, key := range keys {
			if !slices.Contains(shared[owner], key) {
				return false, nil
			}
		}
	}
	return true, nil
}

// decideShared is the one decision of what space shares with actor at now: of chats, by owner, those it shares, and
// whether actor is a member while space is paid for, without which it shares none.
func decideShared(ctx context.Context, q *authzdb.Queries, actor, space string, chats map[string][]string,
	now time.Time,
) (shared map[string][]string, member bool, err error) {
	funding := map[string][]authzdb.ListFundingRow{}
	readFunding := func(user string) ([]authzdb.ListFundingRow, error) {
		rows, ok := funding[user]
		if ok {
			return rows, nil
		}
		rows, err := q.ListFunding(ctx, authzdb.ListFundingParams{UserID: user, Now: now.UnixMilli()})
		funding[user] = rows
		return rows, err
	}
	shared = map[string][]string{}
	rows, err := readFunding(actor)
	if err != nil {
		return nil, false, err
	}
	if !slices.ContainsFunc(rows, func(row authzdb.ListFundingRow) bool { return row.OfSpace && row.SpaceID == space }) {
		return shared, false, nil
	}
	for owner, keys := range chats {
		rows, err := readFunding(owner)
		if err != nil {
			return nil, false, err
		}
		for _, key := range keys {
			if slices.ContainsFunc(rows, func(row authzdb.ListFundingRow) bool {
				return row.SpaceID == space && isFunded(row, key)
			}) {
				shared[owner] = append(shared[owner], key)
			}
		}
	}
	return shared, true, nil
}

// ListSharedChats returns every chat of space's members that space shares with actor now, by owner, reading through
// tx: of each chat assigned there, one by one or as one its owner registered while their Select All is on (C55), what
// FilterSharedChats keeps. Space search reads only these (RFC §7.6).
func ListSharedChats(ctx context.Context, tx *sql.Tx, actor, space string) (map[string][]string, error) {
	rows, err := authzdb.New(tx).ListCandidates(ctx, space)
	if err != nil {
		return nil, err
	}
	candidates := map[string][]string{}
	for _, row := range rows {
		candidates[row.OwnerID] = append(candidates[row.OwnerID], row.ChatKey)
	}
	return FilterSharedChats(ctx, tx, actor, space, candidates)
}
