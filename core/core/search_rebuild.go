package core

import (
	"context"
	"time"

	"telephone.computer/core/store"
	"telephone.computer/shared/logging"
)

// searchRebuildPause paces the rebuild while the app also handles messages and interactive writes.
const searchRebuildPause = 100 * time.Millisecond

type rebuildingSearch struct {
	stop context.CancelFunc
	done <-chan struct{}
}

// startSearchRebuild starts one foreground worker after the store has opened. The caller has the lifecycle turn.
func (c *Core) startSearchRebuild(ctx context.Context) {
	s := c.store.Load()
	if s == nil || c.life.searchRebuild != nil {
		return
	}
	ctx, stop := context.WithCancel(context.WithoutCancel(ctx))
	done := make(chan struct{})
	c.life.searchRebuild = &rebuildingSearch{stop: stop, done: done}
	go func() {
		defer close(done)
		defer stop()
		c.rebuildSearch(ctx, s)
	}()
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

// stopSearchRebuild cancels and joins the worker so no batch survives Background or the store's close.
// The caller has the lifecycle turn.
func (c *Core) stopSearchRebuild() {
	rebuild := c.life.searchRebuild
	if rebuild == nil {
		return
	}
	rebuild.stop()
	<-rebuild.done
	c.life.searchRebuild = nil
}
