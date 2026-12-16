package store

import (
	"bytes"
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
// a message changed since it was asked, by its edit, the user's reply to it or its delete: the change dropped what it
// held (reply_options_edit, reply_options_reply, reply_options_delete), and the answer, made for the message as it
// was, must not bring them back; a deleted message is never asked about again. It reports whether it
// dropped or replaced options the phone held, whose words a write leaves in the WAL: the caller's write then erases
// (Store.WriteOrErase), since an answer of none may follow an unassign of another member's chat (SP-4, C12).
func KeepReplies(ctx context.Context, q *coredb.Queries, chatKey, spaceKey string, asked []ReplyTarget,
	answered []*apiv1.FlaggedMessage,
) (dropped bool, err error) {
	chatID, err := findChatID(ctx, q, chatKey)
	if errors.Is(err, ErrNoChat) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	for _, target := range asked {
		id := target.ID
		i := slices.IndexFunc(answered, func(m *apiv1.FlaggedMessage) bool { return m.GetId() == id })
		if i < 0 || len(answered[i].GetOptions()) == 0 {
			n, err := q.DropReplyOptions(ctx, coredb.DropReplyOptionsParams{ChatID: chatID, MessageID: id,
				SpaceID: spaceKey})
			if err != nil {
				return false, err
			}
			dropped = dropped || n > 0
		}
		if i < 0 {
			continue
		}
		if err := q.KeepReplyFlag(ctx, coredb.KeepReplyFlagParams{ChatID: chatID, MessageID: id}); err != nil {
			return false, err
		}
		if len(answered[i].GetOptions()) == 0 {
			continue
		}
		replaced, err := keepReplyOptions(ctx, q, chatID, spaceKey, target, answered[i])
		if err != nil {
			return false, err
		}
		dropped = dropped || replaced
	}
	return dropped, nil
}

// keepReplyOptions keeps a Space's options for a message the chat still holds as target found it
// (HoldsReplyTarget), and reports whether they replaced different options held for it.
func keepReplyOptions(ctx context.Context, q *coredb.Queries, chatID int64, spaceKey string, target ReplyTarget,
	answered *apiv1.FlaggedMessage,
) (replaced bool, err error) {
	unchanged, err := q.HoldsReplyTarget(ctx, coredb.HoldsReplyTargetParams{ChatID: chatID,
		SourceID: sql.NullString{String: target.ID, Valid: true}, EditedTs: target.EditedTs})
	if err != nil || !unchanged.Valid || !unchanged.Bool {
		return false, err
	}
	options, err := proto.Marshal(answered)
	if err != nil {
		return false, err
	}
	held, err := q.ReadReplyOptions(ctx, coredb.ReadReplyOptionsParams{ChatID: chatID, MessageID: answered.GetId(),
		SpaceID: spaceKey})
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return false, err
	case bytes.Equal(held, options):
		return false, nil
	default:
		replaced = true
	}
	return replaced, q.KeepReplyOptions(ctx, coredb.KeepReplyOptionsParams{ChatID: chatID, MessageID: answered.GetId(),
		SpaceID: spaceKey, Options: options})
}

// DropUnlistedReplyOptions drops every held option of a chat that spaces no longer lists in the Space it was held for,
// and of every Space they no longer list: unassigning, leaving or being removed takes them off the phone (SP-4, C12).
// Whether a Space is paid for plays no part: a lapsed Space keeps its suggestions (BI-6). It reports whether it dropped
// any, so the caller's write erases (Store.WriteOrErase).
func DropUnlistedReplyOptions(ctx context.Context, q *coredb.Queries, spaces Spaces) (dropped bool, err error) {
	held, err := q.ListReplyOptionHolders(ctx)
	if err != nil {
		return false, err
	}
	for _, h := range held {
		if spaces.HoldsChat(h.SpaceID, h.ChatKey) {
			continue
		}
		if err := q.DropChatReplyOptions(ctx, coredb.DropChatReplyOptionsParams{ChatID: h.ChatID,
			SpaceID: h.SpaceID}); err != nil {
			return false, err
		}
		dropped = true
	}
	return dropped, nil
}

// ReplyTarget is a message SuggestionService.Get is asked about, as the phone held it when it asked: its network id,
// and when it was last edited (0 for never), so an answer is kept only for the message it was made for.
type ReplyTarget struct {
	ID       string
	EditedTs int64
}

// ListReplyTargets lists the messages a reply could answer in the window of a chat's timeline that ObserveTimeline
// shows for chatKey, anchorKey and limit, oldest first: each message someone else wrote, once for all its parts, and
// none deleted, with when it was last edited over all its parts, in or out of the window. It lists the newest
// apiv1.SuggestionServiceGetRequest_MessageIdsMaxItems of them, all one SuggestionService.Get asks about.
func (s *Store) ListReplyTargets(ctx context.Context, chatKey, anchorKey string, limit int64) ([]ReplyTarget, error) {
	var targets []ReplyTarget
	err := s.Read(ctx, func(q *coredb.Queries) error {
		anchor, err := findTimelineAnchor(ctx, q, chatKey, anchorKey)
		if err != nil {
			return err
		}
		read, from, n, err := listTimelineWindow(ctx, q, chatKey, anchor.SortTs, anchor.Seq, limit)
		if err != nil || n == 0 {
			return err
		}
		chatID, err := findChatID(ctx, q, chatKey)
		if err != nil {
			return err
		}
		for _, row := range read[from : from+n] {
			if row.FromMe || row.Deleted || !row.SourceID.Valid || !IsWrittenMessage(row.Kind) ||
				slices.ContainsFunc(targets, func(t ReplyTarget) bool { return t.ID == row.SourceID.String }) {
				continue
			}
			edited, err := q.ReadReplyTargetEdit(ctx, coredb.ReadReplyTargetEditParams{ChatID: chatID,
				SourceID: row.SourceID})
			if err != nil {
				return err
			}
			targets = append(targets, ReplyTarget{ID: row.SourceID.String, EditedTs: edited})
		}
		return nil
	})
	return targets[max(0, len(targets)-apiv1.SuggestionServiceGetRequest_MessageIdsMaxItems):], err
}
