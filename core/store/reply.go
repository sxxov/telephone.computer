package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"

	"google.golang.org/protobuf/proto"

	corev1 "telephone.computer/core/api/gen/core/v1"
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
	err := s.Read(ctx, func(q *coredb.Queries) (err error) {
		targets, err = listReplyTargets(ctx, q, chatKey, anchorKey, limit)
		return err
	})
	return targets, err
}

// FindReplyTarget returns the message the timeline row keyed rowKey stands for in the chat keyed chatKey, as it stands:
// its network id, and when it was last edited. It reports false for a key that names no row of the chat, for a row no
// reply could answer (isReplyTarget), and for a message the server has not flagged as needing a reply, which it makes
// no options for: so nothing is sent about it.
func (s *Store) FindReplyTarget(ctx context.Context, chatKey, rowKey string) (ReplyTarget, bool, error) {
	rowid, ok := ParseTimelineRowid(rowKey)
	if !ok {
		return ReplyTarget{}, false, nil
	}
	var target ReplyTarget
	err := s.Read(ctx, func(q *coredb.Queries) error {
		row, err := q.ReadReplyTargetSource(ctx, coredb.ReadReplyTargetSourceParams{Rowid: rowid, ChatKey: chatKey,
			Written: writtenMessageKinds[0], OrWritten: writtenMessageKinds[1]})
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		edited, err := q.ReadReplyTargetEdit(ctx, coredb.ReadReplyTargetEditParams{ChatID: row.ChatID,
			SourceID: sql.NullString{String: row.SourceID, Valid: true}})
		target = ReplyTarget{ID: row.SourceID, EditedTs: edited}
		return err
	})
	return target, target.ID != "" && err == nil, err
}

// ListReplyMisses lists, newest first, the messages of the window ListReplyTargets lists that the Space keyed spaceKey
// has no options for though they need a reply: each flagged, holding neither the Space's options nor its none mark
// (KeepGeneratedReply), and with no reply of the user's, which would drop any options made for it.
func (s *Store) ListReplyMisses(ctx context.Context, chatKey, anchorKey string, limit int64, spaceKey string) (
	[]ReplyTarget, error,
) {
	var misses []ReplyTarget
	err := s.Read(ctx, func(q *coredb.Queries) error {
		targets, err := listReplyTargets(ctx, q, chatKey, anchorKey, limit)
		if err != nil || len(targets) == 0 {
			return err
		}
		chatID, err := findChatID(ctx, q, chatKey)
		if err != nil {
			return err
		}
		ids := make([]string, len(targets))
		for i, target := range targets {
			ids[i] = target.ID
		}
		encoded, err := json.Marshal(ids)
		if err != nil {
			return err
		}
		missed, err := q.ListReplyMisses(ctx, coredb.ListReplyMissesParams{ChatID: chatID, Ids: string(encoded),
			SpaceID: spaceKey})
		if err != nil {
			return err
		}
		for _, target := range slices.Backward(targets) {
			if slices.Contains(missed, target.ID) {
				misses = append(misses, target)
			}
		}
		return nil
	})
	return misses, err
}

// listReplyTargets is ListReplyTargets' read, through q.
func listReplyTargets(ctx context.Context, q *coredb.Queries, chatKey, anchorKey string, limit int64) (
	[]ReplyTarget, error,
) {
	anchor, err := findTimelineAnchor(ctx, q, chatKey, anchorKey)
	if err != nil {
		return nil, err
	}
	read, from, n, err := listTimelineWindow(ctx, q, chatKey, anchor.SortTs, anchor.Seq, limit)
	if err != nil || n == 0 {
		return nil, err
	}
	chatID, err := findChatID(ctx, q, chatKey)
	if err != nil {
		return nil, err
	}
	var targets []ReplyTarget
	for _, row := range read[from : from+n] {
		if !isReplyTarget(row) ||
			slices.ContainsFunc(targets, func(t ReplyTarget) bool { return t.ID == row.SourceID.String }) {
			continue
		}
		edited, err := q.ReadReplyTargetEdit(ctx, coredb.ReadReplyTargetEditParams{ChatID: chatID,
			SourceID: row.SourceID})
		if err != nil {
			return nil, err
		}
		targets = append(targets, ReplyTarget{ID: row.SourceID.String, EditedTs: edited})
	}
	return targets[max(0, len(targets)-apiv1.SuggestionServiceGetRequest_MessageIdsMaxItems):], nil
}

// KeepGeneratedReply keeps what SuggestionService.Generate answered for target, a message of the chat keyed chatKey,
// in the Space keyed spaceKey: its options, as KeepReplies keeps a Get's answer of them (only for the message as it
// was listed), or nil for a generation refused or failed. When the Space then holds no options for the message, it
// marks it as having none until the chat opens again (ClearReplyNone), so the screen draws a plain message and the
// core asks no more in this open. It reports whether it replaced different options held for the message, which its
// write erases (Store.WriteOrErase).
func KeepGeneratedReply(ctx context.Context, q *coredb.Queries, chatKey, spaceKey string, target ReplyTarget,
	options []*apiv1.SuggestionOption,
) (replaced bool, err error) {
	chatID, err := findChatID(ctx, q, chatKey)
	if errors.Is(err, ErrNoChat) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if len(options) > 0 {
		replaced, err = KeepReplies(ctx, q, chatKey, spaceKey, []ReplyTarget{target},
			[]*apiv1.FlaggedMessage{{Id: target.ID, Options: options}})
		if err != nil {
			return false, err
		}
	}
	_, err = q.ReadReplyOptions(ctx, coredb.ReadReplyOptionsParams{ChatID: chatID, MessageID: target.ID,
		SpaceID: spaceKey})
	if !errors.Is(err, sql.ErrNoRows) {
		return replaced, err
	}
	return replaced, q.MarkReplyNone(ctx, coredb.MarkReplyNoneParams{ChatID: chatID, MessageID: target.ID,
		SpaceID: spaceKey})
}

// ClearReplyNone takes every none mark of the chat keyed chatKey (KeepGeneratedReply), as it opens: each flagged
// message with no options may be asked for once more. A chat the phone does not hold has none.
func (s *Store) ClearReplyNone(ctx context.Context, chatKey string) error {
	return s.Write(ctx, func(q *coredb.Queries) error {
		chatID, err := findChatID(ctx, q, chatKey)
		if errors.Is(err, ErrNoChat) {
			return nil
		}
		if err != nil {
			return err
		}
		return q.ClearReplyNone(ctx, chatID)
	})
}

// isReplyTarget reports whether a reply could answer the message row is a part of: someone else's, with a network id,
// not deleted, and written (IsWrittenMessage), the only messages the server flags as needing a reply.
// ReadReplyTargetSource carries the same clauses in SQL.
func isReplyTarget(row coredb.ListTimelineAtOrBeforeRow) bool {
	return !row.FromMe && !row.Deleted && row.SourceID.Valid && IsWrittenMessage(row.Kind)
}

// BuildReplyOption returns an option our server made, its text and the memories it cites by id, as a timeline row and
// Ask's answer draw it: the count of those memories, and the name of the Space whose memories made it. It takes the
// option's values rather than the server's message, as the client's calls do, since the server's option and the row's
// are two contracts and no schema generates one from the other.
func BuildReplyOption(text string, memoryIDs []string, spaceName string) *corev1.ReplyOption {
	return &corev1.ReplyOption{Text: text, MemoryCount: uint32(len(memoryIDs)), SpaceName: spaceName}
}
