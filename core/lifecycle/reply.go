package lifecycle

import (
	"context"

	"telephone.computer/shared/logging"
)

// refreshReplies asks our server, apart from the caller, for the suggestions of each timeline a screen observes
// (Sync.RefreshReplies), unless the core names no server. Each call it makes has its own deadline, so the ask keeps
// ctx's values alone; its failure leaves what the phone holds (logRepliesFailure).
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

// askReplies asks our server, within ctx, for the suggestions of each timeline a screen observes (Sync.RefreshReplies),
// unless the core names no server. Its failure leaves what the phone holds, and fails no Wake (logRepliesFailure).
func (l *Service) askReplies(ctx context.Context) {
	if windows := l.windows.Load(); windows != nil {
		l.logRepliesFailure(ctx, windows.RefreshReplies(ctx))
	}
}

// logRepliesFailure logs a failed ask for suggestions by its class alone: never a word, an id or a count.
func (l *Service) logRepliesFailure(ctx context.Context, err error) {
	if err != nil && ctx.Err() == nil {
		l.log.WarnContext(ctx, "the suggestions of the observed chats could not be read", logging.Attr.LogErrClass(err))
	}
}
