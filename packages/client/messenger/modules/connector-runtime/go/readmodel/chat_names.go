package readmodel

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"telephone.computer/connector-runtime/localmatrix"
)

// chatName is a chat's own name and avatar (nil when unknown) and, for a
// direct chat without a name of its own, the other person, who titles it by
// the label the app gives people (PersonLabel) and gives it their avatar.
// That is the condition under which bridgev2's PrivateChatPortalMeta would
// copy the person's name and avatar into the portal, applied at read time
// instead: bridgev2 does not save that copy when the person is renamed, and
// an unnamed person would leave it empty.
type chatName struct {
	title, avatar *string
	peer          string
	// group is a saved portal that is not a direct chat.
	group bool
}

func readChatName(ctx context.Context, txn *sql.Tx, network, portalID, receiverID string) (chatName, error) {
	var title, avatar, peer, roomType string
	// A chat's own avatar is its room's avatar state: the local adapter
	// hints the chat when that state changes, before the bridge saves the
	// portal (localmatrix SendState).
	err := txn.QueryRowContext(ctx, `SELECT p.name,
			CASE WHEN s.room_id IS NULL THEN p.avatar_mxc ELSE COALESCE(json_extract(s.content, '$.url'), '') END,
			CASE WHEN p.room_type = 'dm' AND NOT p.name_is_custom THEN COALESCE(p.other_user_id, '') ELSE '' END,
			p.room_type
		FROM portal AS p LEFT JOIN local_room_state AS s
			ON s.room_id = p.mxid AND s.event_type = 'm.room.avatar' AND s.state_key = ''
		WHERE p.bridge_id = ? AND p.id = ? AND p.receiver = ?`,
		localmatrix.BridgeID(network), portalID, receiverID).Scan(&title, &avatar, &peer, &roomType)
	if errors.Is(err, sql.ErrNoRows) {
		return chatName{}, nil
	}
	if err != nil {
		return chatName{}, fmt.Errorf("read chat title: %w", err)
	}
	return chatName{title: nullable(title), avatar: nullable(avatar), peer: peer, group: roomType != "dm"}, nil
}

// directPeer is how the other person of a direct chat shows it: by their
// label and their avatar.
type directPeer struct {
	label  Label
	avatar *string
}

// readPeers reads the people of one page of chats in one profile read: the
// other people of direct chats and the newest senders of groups. Empty ids
// and repeats are skipped.
func readPeers(ctx context.Context, txn *sql.Tx, network string, people []string) (map[string]directPeer, error) {
	var ids []string
	peers := map[string]directPeer{}
	for _, person := range people {
		if _, seen := peers[person]; person != "" && !seen {
			ids, peers[person] = append(ids, person), directPeer{}
		}
	}
	if len(ids) == 0 {
		return peers, nil
	}
	profiles, err := readProfiles(ctx, txn, network, ids)
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		peers[id] = directPeer{label: PersonLabel(id, profiles[id]), avatar: profiles[id].Avatar}
	}
	return peers, nil
}

// shown is the chat's title in full, its lighter note, if any, and its
// avatar: its own, or a direct chat's other person's.
func (name chatName) shown(peers map[string]directPeer) (title, note, avatar *string) {
	if name.peer == "" {
		return name.title, nil, name.avatar
	}
	other := peers[name.peer]
	return nullable(other.label.Text), nullable(other.label.Note), other.avatar
}
