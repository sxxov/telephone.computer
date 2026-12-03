package store

import (
	"context"
	"database/sql"
	"errors"

	coredb "telephone.computer/core/store/gen"
)

// FindOwnReaction returns the user's reaction with emoji to the message part, from any device, and false when they
// have none: the reaction they take back, named by what its row holds.
func (s *Store) FindOwnReaction(ctx context.Context, part MessagePart, emoji string) (coredb.Reaction, bool, error) {
	var reaction coredb.Reaction
	err := s.Read(ctx, func(q *coredb.Queries) (err error) {
		reaction, err = q.FindOwnReaction(ctx, coredb.FindOwnReactionParams{ChatID: part.Chat, SourceID: part.Message,
			Emoji: emoji})
		return err
	})
	if errors.Is(err, sql.ErrNoRows) {
		return coredb.Reaction{}, false, nil
	}
	return reaction, err == nil, err
}
