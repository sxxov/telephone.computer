package lifecycle

import (
	"context"

	"telephone.computer/core/store"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/tokenizer/rebuild"
)

// startSearchRebuild starts one foreground worker after the store has opened. The caller has the lifecycle turn.
func (l *Service) startSearchRebuild(ctx context.Context) {
	if s := l.store.Load(); s != nil {
		l.searchRebuild.start(ctx, func(ctx context.Context) { l.rebuildSearch(ctx, s) })
	}
}

func (l *Service) rebuildSearch(ctx context.Context, s *store.Store) {
	if err := rebuild.RunPaced(ctx, s.RebuildSearchStep); err != nil && ctx.Err() == nil {
		l.log.ErrorContext(ctx, "the message search rebuild stopped", logging.Attr.LogErrClass(err))
	}
}
