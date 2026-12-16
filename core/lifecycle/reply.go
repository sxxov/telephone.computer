package lifecycle

import (
	"context"

	"telephone.computer/shared/logging"
)

// refreshReplies asks our server, apart from the caller, for the suggestions of each timeline a screen observes, and
// generates those missing (Sync.RefreshReplies), unless the core names no server. Each call it makes has its own
// deadline, so the ask keeps ctx's values alone; its failure leaves what the phone holds (logRepliesFailure).
func (l *Service) refreshReplies(ctx context.Context) {
	if windows := l.windows.Load(); windows != nil {
		ctx := context.WithoutCancel(ctx)
		go func() { l.logRepliesFailure(ctx, windows.RefreshReplies(ctx)) }()
	}
}

// ringReplies answers our server's doorbell apart from the caller (Sync.RingReplies), unless the core names no server,
// as refreshReplies asks.
func (l *Service) ringReplies(ctx context.Context) {
	if windows := l.windows.Load(); windows != nil {
		ctx := context.WithoutCancel(ctx)
		go func() { l.logRepliesFailure(ctx, windows.RingReplies(ctx)) }()
	}
}

// fetchRepliesWithin asks our server for the flags and options of each timeline a screen observes (Sync.FetchReplies)
// within ctx, for the caller to wait on: a Wake away from the foreground asks within its own deadline, after its pass,
// and generates nothing. Its failure leaves what the phone holds, and fails no Wake (logRepliesFailure).
func (l *Service) fetchRepliesWithin(ctx context.Context) {
	if windows := l.windows.Load(); windows != nil {
		l.logRepliesFailure(ctx, windows.FetchReplies(ctx))
	}
}

// logRepliesFailure logs a failed ask for suggestions by its class alone: never a word, an id or a count.
func (l *Service) logRepliesFailure(ctx context.Context, err error) {
	if err != nil && ctx.Err() == nil {
		l.log.WarnContext(ctx, "the suggestions of the observed chats could not be read", logging.Attr.LogErrClass(err))
	}
}
