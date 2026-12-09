package store

import (
	"context"

	"maunium.net/go/mautrix/event"

	coredb "telephone.computer/core/store/gen"
)

// PostingRights is what the chat's room states of whether the account may post in it: the account's membership, the
// level the room needs for a message and the account's own level. A room that states none leaves the account a member
// with every level zero, which may post, as a direct chat's does.
type PostingRights struct {
	Membership   event.Membership
	MessageLevel int
	OwnLevel     int
}

// CanPost reports whether the account is in the room and its level reaches what a message needs there. It reads no
// network's name and no capability of the room's features: the source states it in the room alone.
func (r PostingRights) CanPost() bool {
	return r.Membership == event.MembershipJoin && r.OwnLevel >= r.MessageLevel
}

// ReadChatPostingRights returns what the room last stated of who may post in the chat with the id, as the Matrix side
// stored it.
func (s *Store) ReadChatPostingRights(ctx context.Context, chat int64) (rights PostingRights, err error) {
	err = s.Read(ctx, func(q *coredb.Queries) error {
		stored, err := q.ReadChatPostingRights(ctx, chat)
		rights = PostingRights{Membership: event.Membership(stored.Membership), MessageLevel: int(stored.MessageLevel),
			OwnLevel: int(stored.OwnLevel)}
		return err
	})
	return rights, err
}
