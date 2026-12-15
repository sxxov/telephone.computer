package suggest

import (
	"context"
	"database/sql"
	"slices"

	suggestdb "telephone.computer/server/suggest/gen"
)

// MarkReplyable flags, through tx, a control transaction, the messages ids of c as needing a reply, on the canonical
// chat c is a copy of, so every member's copy shares the flag. A flag never clears (C24), and one already there stands,
// so members' classifications of one message union. A chat never registered has no canonical chat, and is flagged
// nothing.
func MarkReplyable(ctx context.Context, tx *sql.Tx, c Chat, ids []string) error {
	canonical, ok, err := ReadCanonical(ctx, tx, c)
	if err != nil || !ok {
		return err
	}
	db := suggestdb.New(tx)
	for _, id := range ids {
		if err := db.AddReplyable(ctx, suggestdb.AddReplyableParams{CanonicalID: canonical, MessageID: id}); err != nil {
			return err
		}
	}
	return nil
}

// ListReplyable returns, through tx, those of the messages ids of c that any member's window flagged, in ids' order:
// none when c was never registered.
func ListReplyable(ctx context.Context, tx *sql.Tx, c Chat, ids []string) ([]string, error) {
	canonical, ok, err := ReadCanonical(ctx, tx, c)
	if err != nil || !ok {
		return nil, err
	}
	return FilterReplyable(ctx, tx, canonical, ids)
}

// FilterReplyable returns, through tx, those of the messages ids of the canonical chat that any member's window
// flagged, in ids' order: ListReplyable for a caller that has read the canonical id already.
func FilterReplyable(ctx context.Context, tx *sql.Tx, canonical string, ids []string) ([]string, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	flagged, err := suggestdb.New(tx).ListReplyable(ctx, suggestdb.ListReplyableParams{CanonicalID: canonical,
		Messages: ids})
	if err != nil {
		return nil, err
	}
	var out []string
	for _, id := range ids {
		if slices.Contains(flagged, id) {
			out = append(out, id)
		}
	}
	return out, nil
}
