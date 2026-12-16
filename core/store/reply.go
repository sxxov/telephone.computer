package store

import (
	"context"
	"database/sql"
	"errors"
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

// KeepReplies keeps what SuggestionService.Get answered for the messages asked of the chat keyed chatKey in the Space
// keyed spaceKey: a flag for each message answered, and the Space's options for each answered with some. An asked
// message answered with none, or not answered, holds none for that Space from then on: the server no longer has any.
// An answer for a message not asked is not kept, nor any for a chat the phone no longer holds. Nor are the options of
// a message deleted since it was asked: its delete dropped what it held (reply_options_edit, reply_options_delete),
// and no later ask names it, so options kept for it would hold their words past the delete.
func KeepReplies(ctx context.Context, q *coredb.Queries, chatKey, spaceKey string, asked []string,
	answered []*apiv1.FlaggedMessage,
) error {
	chatID, err := findChatID(ctx, q, chatKey)
	if errors.Is(err, ErrNoChat) {
		return nil
	}
	if err != nil {
		return err
	}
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
		shown, err := q.HoldsShownMessage(ctx, coredb.HoldsShownMessageParams{ChatID: chatID,
			SourceID: sql.NullString{String: id, Valid: true}})
		if err != nil {
			return err
		}
		if !shown {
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

// ListReplyTargets lists the network ids of the messages a reply could answer in the window of a chat's timeline that
// ObserveTimeline shows for chatKey, anchorKey and limit, oldest first: each message someone else wrote, once for all
// its parts, and none deleted. It lists the newest apiv1.SuggestionServiceGetRequest_MessageIdsMaxItems of them, all
// one SuggestionService.Get asks about.
func (s *Store) ListReplyTargets(ctx context.Context, chatKey, anchorKey string, limit int64) ([]string, error) {
	var ids []string
	err := s.Read(ctx, func(q *coredb.Queries) error {
		anchor, err := findTimelineAnchor(ctx, q, chatKey, anchorKey)
		if err != nil {
			return err
		}
		read, from, n, err := listTimelineWindow(ctx, q, chatKey, anchor.SortTs, anchor.Seq, limit)
		if err != nil {
			return err
		}
		for _, row := range read[from : from+n] {
			if row.FromMe || row.Deleted || !row.SourceID.Valid || !IsWrittenMessage(row.Kind) ||
				slices.Contains(ids, row.SourceID.String) {
				continue
			}
			ids = append(ids, row.SourceID.String)
		}
		return nil
	})
	return ids[max(0, len(ids)-apiv1.SuggestionServiceGetRequest_MessageIdsMaxItems):], err
}
