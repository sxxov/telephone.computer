package core

import (
	"context"

	"telephone.computer/core/store"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/tokenizer/rebuild"
)

// startSearchRebuild starts one foreground worker after the store has opened. The caller has the lifecycle turn.
func (c *Core) startSearchRebuild(ctx context.Context) {
	if s := c.store.Load(); s != nil {
		c.life.searchRebuild.start(ctx, func(ctx context.Context) { c.rebuildSearch(ctx, s) })
	}
}

func (c *Core) rebuildSearch(ctx context.Context, s *store.Store) {
	if err := rebuild.RunPaced(ctx, s.RebuildSearchStep); err != nil && ctx.Err() == nil {
		c.log.ErrorContext(ctx, "the message search rebuild stopped", logging.Attr.LogErrClass(err))
	}
}
