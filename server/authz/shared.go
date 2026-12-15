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
	shared, _, err := decideShared(ctx, authzdb.New(tx), actor, space, chats, time.Now(), true)
	return shared, err
}

// FilterSharedChatsByAssignment returns those of chats, by owner, that space shares with actor by membership and
// assignment alone, paid for or not, reading through tx: FilterSharedChats' rule with its entitlement clause lifted.
// The actor is a member, and each chat's owner assigned it there, one by one or by Select All. A revocation decides by
// it which of a Space's reply options lost their chat (RFC §7.6): a lapse writes nothing, so it takes none away
// (SP-8), and only the unassign, the departure or the delete does. It grants no read: every read of memories or
// options asks the paid rule.
func FilterSharedChatsByAssignment(ctx context.Context, tx *sql.Tx, actor, space string,
	chats map[string][]string,
) (map[string][]string, error) {
	shared, _, err := decideShared(ctx, authzdb.New(tx), actor, space, chats, time.Now(), false)
	return shared, err
}

// CheckSharedChats reports whether space shares every one of chats, by owner, with actor now, reading through tx, the
// transaction that acts on the decision: FilterSharedChats' decision, which with no chats still needs actor to be a
// member while space is paid for. A suggestion's row is read or written only while it holds for every chat the row's
// options came from (RFC §7.6).
func CheckSharedChats(ctx context.Context, tx *sql.Tx, actor, space string, chats map[string][]string) (bool, error) {
	shared, member, err := decideShared(ctx, authzdb.New(tx), actor, space, chats, time.Now(), true)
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
// whether actor is a member, while space is paid for when paid is set, without which it shares none. With paid unset
// its entitlement clause is lifted, and membership and assignment alone decide.
func decideShared(ctx context.Context, q *authzdb.Queries, actor, space string, chats map[string][]string,
	now time.Time, paid bool,
) (shared map[string][]string, member bool, err error) {
	funding := map[string][]authzdb.ListFundingRow{}
	readFunding := func(user string) ([]authzdb.ListFundingRow, error) {
		rows, ok := funding[user]
		if ok {
			return rows, nil
		}
		rows, err := listShares(ctx, q, user, now, paid)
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

// listShares is ListFunding's rows of user at now when paid is set, and otherwise ListSharing's, in ListFunding's
// shape: the same kinds, in the same order, with no end, so one rule (isFunded) reads both.
func listShares(ctx context.Context, q *authzdb.Queries, user string, now time.Time, paid bool) (
	[]authzdb.ListFundingRow, error,
) {
	if paid {
		return q.ListFunding(ctx, authzdb.ListFundingParams{UserID: user, Now: now.UnixMilli()})
	}
	rows, err := q.ListSharing(ctx, user)
	shares := make([]authzdb.ListFundingRow, len(rows))
	for i, row := range rows {
		shares[i] = authzdb.ListFundingRow{OfSpace: row.OfSpace == 1, SpaceID: row.SpaceID, ChatKey: row.ChatKey,
			Since: row.Since}
	}
	return shares, err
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
