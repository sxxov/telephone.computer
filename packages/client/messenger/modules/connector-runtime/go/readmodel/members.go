package readmodel

import (
	"context"
	"database/sql"
	"fmt"
	"sort"

	"telephone.computer/connector-runtime/localmatrix"
)

// Member is one person in a group chat: a source user the bridge made a
// ghost for, or the linked account itself.
type Member struct {
	// UserID is the source user's id, as getProfiles reads it; for the linked
	// account itself it is the account id.
	UserID string
	// Self is the linked account.
	Self bool
	// Admin is true for a group admin.
	Admin bool
}

// MembersQuery pages one group chat's joined members, admins first.
type MembersQuery struct {
	Network string
	ChatKey string
	// After is how many members earlier pages returned.
	After int
	Limit int
}

// Members is one page of a chat's people. Total counts every joined member
// (the bridge bot not), More says that more follow.
type Members struct {
	Found   bool
	Group   bool
	Members []Member
	Total   int
	More    bool
}

// ReadMembers lists the joined members of a group chat: admins before others,
// higher power levels first and the linked account first among equals, then by
// user id so a page is the same on every read. A direct chat has no list.
func ReadMembers(ctx context.Context, db *sql.DB, query MembersQuery) (Members, error) {
	if query.Limit < 1 || query.After < 0 {
		return Members{}, ErrInvalidQuery
	}
	var page Members
	err := readTx(ctx, db, func(txn *sql.Tx) error {
		chat, found, err := readChat(ctx, txn, query.Network, query.ChatKey)
		if err != nil || !found {
			return err
		}
		name, err := readChatName(ctx, txn, query.Network, chat.portalID, chat.receiverID)
		if err != nil {
			return err
		}
		page.Found, page.Group = true, name.group
		if !name.group {
			return nil
		}
		levels, err := readPowerLevels(ctx, txn, chat.roomID)
		if err != nil {
			return err
		}
		everyone, err := readJoined(ctx, txn, chat, levels)
		if err != nil {
			return err
		}
		page.Total = len(everyone)
		start := min(query.After, len(everyone))
		end := min(start+query.Limit, len(everyone))
		page.Members, page.More = everyone[start:end], end < len(everyone)
		return nil
	})
	return page, err
}

// readJoined reads every joined member of the room except the bridge bot,
// sorted for paging.
func readJoined(ctx context.Context, txn *sql.Tx, chat chatIdentity, levels PowerLevels) ([]Member, error) {
	rows, err := txn.QueryContext(ctx, `SELECT user_id FROM local_room_member
		WHERE room_id = ? AND membership = 'join' AND user_id != ?`, chat.roomID, string(localmatrix.BotUserID))
	if err != nil {
		return nil, fmt.Errorf("read chat members: %w", err)
	}
	var members []Member
	var rank = map[string]int{}
	for rows.Next() {
		var mxid string
		if err := rows.Scan(&mxid); err != nil {
			_ = rows.Close()
			return nil, fmt.Errorf("scan chat member: %w", err)
		}
		member := Member{Admin: levels.LevelOf(mxid) >= AdminLevel}
		if mxid == string(localmatrix.OwnerID) {
			member.Self, member.UserID = true, chat.accountID
		} else if ghost, ok := localmatrix.GhostUserID(mxid); ok {
			member.UserID = string(ghost)
		} else {
			continue
		}
		rank[member.UserID] = levels.LevelOf(mxid)
		members = append(members, member)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return nil, fmt.Errorf("read chat members: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("read chat members: %w", err)
	}
	sort.Slice(members, func(a, b int) bool {
		left, right := members[a], members[b]
		if left.Admin != right.Admin {
			return left.Admin
		}
		if rank[left.UserID] != rank[right.UserID] {
			return rank[left.UserID] > rank[right.UserID]
		}
		if left.Self != right.Self {
			return left.Self
		}
		return left.UserID < right.UserID
	})
	return members, nil
}
