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
// the label the app gives people (PersonLabel). That is the condition under
// which bridgev2's PrivateChatPortalMeta would copy the person's name into
// the portal, applied at read time instead: bridgev2 does not save that copy
// when the person is renamed, and an unnamed person would leave it empty.
type chatName struct {
	title, avatar *string
	peer          string
}

func readChatName(ctx context.Context, txn *sql.Tx, network, portalID, receiverID string) (chatName, error) {
	var title, avatar, peer string
	err := txn.QueryRowContext(ctx, `SELECT name, avatar_mxc,
			CASE WHEN room_type = 'dm' AND NOT name_is_custom THEN COALESCE(other_user_id, '') ELSE '' END
		FROM portal WHERE bridge_id = ? AND id = ? AND receiver = ?`,
		localmatrix.BridgeID(network), portalID, receiverID).Scan(&title, &avatar, &peer)
	if errors.Is(err, sql.ErrNoRows) {
		return chatName{}, nil
	}
	if err != nil {
		return chatName{}, fmt.Errorf("read chat title: %w", err)
	}
	return chatName{title: nullable(title), avatar: nullable(avatar), peer: peer}, nil
}

// peerLabels labels the other people of direct chats in one profile read.
func peerLabels(ctx context.Context, txn *sql.Tx, network string, names []chatName) (map[string]Label, error) {
	var peers []string
	labels := map[string]Label{}
	for _, name := range names {
		if _, seen := labels[name.peer]; name.peer != "" && !seen {
			peers, labels[name.peer] = append(peers, name.peer), Label{}
		}
	}
	if len(peers) == 0 {
		return labels, nil
	}
	profiles, err := readProfiles(ctx, txn, network, peers)
	if err != nil {
		return nil, err
	}
	for _, peer := range peers {
		labels[peer] = PersonLabel(peer, profiles[peer])
	}
	return labels, nil
}

// titled is the chat's title in full and its lighter note, if any.
func (name chatName) titled(labels map[string]Label) (*string, *string) {
	if name.peer == "" {
		return name.title, nil
	}
	label := labels[name.peer]
	return nullable(label.Text), nullable(label.Note)
}
