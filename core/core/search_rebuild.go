package core

import (
	"context"
	"time"

	"telephone.computer/core/store"
	"telephone.computer/shared/logging"
)

// searchRebuildPause paces the rebuild while the app also handles messages and interactive writes.
const searchRebuildPause = 100 * time.Millisecond

// startSearchRebuild starts one foreground worker after the store has opened. The caller has the lifecycle turn.
func (c *Core) startSearchRebuild(ctx context.Context) {
	if s := c.store.Load(); s != nil {
		c.life.searchRebuild.start(ctx, func(ctx context.Context) { c.rebuildSearch(ctx, s) })
	}
}

func (c *Core) rebuildSearch(ctx context.Context, s *store.Store) {
	for ctx.Err() == nil {
		done, err := s.RebuildStep(ctx)
		if err != nil {
			if ctx.Err() == nil {
				c.log.ErrorContext(ctx, "the message search rebuild stopped", logging.Attr.ErrClass(err))
			}
			return
		}
		if done {
			return
		}
		pause := time.NewTimer(searchRebuildPause)
		select {
		case <-ctx.Done():
			pause.Stop()
			return
		case <-pause.C:
		}
	}
}
