package bridge

import (
	"context"

	coredb "telephone.computer/core/store/gen"
)

// holdsReplyOptions reports whether any Space holds options for the message keyed message of the chat, read in the
// write that is about to change it, so the write knows whether its trigger drops content it must erase. A message
// keyed "" is none: a part that replies to nothing.
func holdsReplyOptions(ctx context.Context, q *coredb.Queries, chat int64, message string) (bool, error) {
	if message == "" {
		return false, nil
	}
	return q.HoldsReplyOptions(ctx, coredb.HoldsReplyOptionsParams{ChatID: chat, MessageID: message})
}
