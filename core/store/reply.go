package store

import (
	"context"
	"slices"

	"google.golang.org/protobuf/proto"

	coredb "telephone.computer/core/store/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
)

// KeepReplyFlags keeps the server's flags that the messages ids name, of the chat chatID, need a reply. Flags held
// already stay, and none is ever taken back.
func KeepReplyFlags(ctx context.Context, q *coredb.Queries, chatID int64, ids []string) error {
	for _, id := range ids {
		if err := q.KeepReplyFlag(ctx, coredb.KeepReplyFlagParams{ChatID: chatID, MessageID: id}); err != nil {
			return err
		}
	}
	return nil
}

// KeepReplies keeps what SuggestionService.Get answered for the messages asked of the chat chatID in the Space keyed
// spaceKey: a flag for each message answered, and the Space's options for each answered with some. An asked message
// answered with none, or not answered, holds none for that Space from then on: the server no longer has any. An answer
// for a message not asked is not kept.
func KeepReplies(ctx context.Context, q *coredb.Queries, chatID int64, spaceKey string, asked []string,
	answered []*apiv1.FlaggedMessage,
) error {
	for _, id := range asked {
		i := slices.IndexFunc(answered, func(m *apiv1.FlaggedMessage) bool { return m.GetId() == id })
		if i < 0 || len(answered[i].GetOptions()) == 0 {
			if err := q.DropReplyOptions(ctx, coredb.DropReplyOptionsParams{ChatID: chatID, MessageID: id,
				SpaceID: spaceKey}); err != nil {
				return err
			}
		}
		if i < 0 {
			continue
		}
		if err := q.KeepReplyFlag(ctx, coredb.KeepReplyFlagParams{ChatID: chatID, MessageID: id}); err != nil {
			return err
		}
		if len(answered[i].GetOptions()) == 0 {
			continue
		}
		options, err := proto.Marshal(answered[i])
		if err != nil {
			return err
		}
		if err := q.KeepReplyOptions(ctx, coredb.KeepReplyOptionsParams{ChatID: chatID, MessageID: id,
			SpaceID: spaceKey, Options: options}); err != nil {
			return err
		}
	}
	return nil
}

// HoldsUnlistedReplyOptions reports whether options are held for a chat that spaces no longer lists in their Space,
// so the caller knows DropUnlistedReplyOptions will delete content, and erases (Store.Erase) rather than writes.
func HoldsUnlistedReplyOptions(ctx context.Context, q *coredb.Queries, spaces Spaces) (bool, error) {
	unlisted, err := listUnlistedReplyOptions(ctx, q, spaces)
	return len(unlisted) > 0, err
}

// DropUnlistedReplyOptions drops every held option of a chat that spaces no longer lists in the Space it was held for,
// and of every Space they no longer list: unassigning, leaving or being removed takes them off the phone (SP-4, C12).
// Whether a Space is paid for plays no part: a lapsed Space keeps its suggestions (BI-6).
func DropUnlistedReplyOptions(ctx context.Context, q *coredb.Queries, spaces Spaces) error {
	unlisted, err := listUnlistedReplyOptions(ctx, q, spaces)
	if err != nil {
		return err
	}
	for _, held := range unlisted {
		if err := q.DropChatReplyOptions(ctx, coredb.DropChatReplyOptionsParams{ChatID: held.ChatID,
			SpaceID: held.SpaceID}); err != nil {
			return err
		}
	}
	return nil
}

func listUnlistedReplyOptions(ctx context.Context, q *coredb.Queries, spaces Spaces) (
	[]coredb.ListReplyOptionHoldersRow, error,
) {
	held, err := q.ListReplyOptionHolders(ctx)
	return slices.DeleteFunc(held, func(h coredb.ListReplyOptionHoldersRow) bool {
		return spaces.HoldsChat(h.SpaceID, h.ChatKey)
	}), err
}
