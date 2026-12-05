package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	coredb "telephone.computer/core/store/gen"
)

// ObserveDraft streams the draft of the chat req names, as ChatService.ObserveDraft does: a snapshot of its one row,
// empty while the chat has no draft, or of none when the phone holds no such chat, and then keyed changes as writes
// commit, the chat's removal among them.
func (s *Store) ObserveDraft(ctx context.Context, req *corev1.ObserveDraftRequest,
	send func(*corev1.ObserveDraftResponse) error) error {
	return Observe(ctx, s, func(ctx context.Context, q *coredb.Queries, _ time.Time) ([]*corev1.Draft, time.Time,
		error) {
		drafts, err := q.ListDraft(ctx, req.ChatKey)
		if err != nil {
			return nil, time.Time{}, err
		}
		rows := make([]*corev1.Draft, len(drafts))
		for i, d := range drafts {
			rows[i] = &corev1.Draft{Key: d.Key, Text: d.Text, ReplyToKey: d.ReplyTo, Revision: uint64(d.Revision)}
		}
		return rows, time.Time{}, nil
	}, corev1.NewObserveDraftResponse, send)
}

// SetDraft writes the draft of the chat req names, as ChatService.SetDraft does, and reports whether it was kept: a
// draft stored at or above req's revision stands, and nothing changes. A draft that holds no text and replies to
// nothing is removed once it is kept, so the revision decides a removal as it decides a write. A key that names no
// chat fails with ErrNoChat.
func (s *Store) SetDraft(ctx context.Context, req *corev1.SetDraftRequest) (kept bool, err error) {
	err = s.Write(ctx, func(q *coredb.Queries) error {
		chat, missing := q.LoadChat(ctx, req.ChatKey)
		if errors.Is(missing, sql.ErrNoRows) {
			return ErrNoChat
		} else if missing != nil {
			return missing
		}
		// SQLite's integers stop at int64's range, a count no app's composer reaches.
		written, err := q.UpsertDraft(ctx, coredb.UpsertDraftParams{ChatID: chat.ID, Text: req.Text,
			ReplyTo: req.ReplyToKey, Revision: int64(req.Revision)})
		if err != nil || written == 0 {
			return err
		}
		kept = true
		if req.Text == "" && req.ReplyToKey == "" {
			return q.DeleteDraft(ctx, chat.ID)
		}
		return nil
	})
	return kept, err
}
