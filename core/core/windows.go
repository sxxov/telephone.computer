package core

import (
	"context"
	"errors"
	"fmt"

	coresync "telephone.computer/core/sync"
)

// uploading is the foreground's upload loop, the memory windows' Run, on a goroutine of its own.
type uploading struct {
	stop context.CancelFunc
	// done is closed once Run has returned.
	done <-chan struct{}
}

// startUploads starts the foreground's upload loop with ctx's values, unless it runs already or the core names no
// server. The loop reads the server's state for the chats it uploads (Sync.Refresh). The caller has the turn.
func (c *Core) startUploads(ctx context.Context) {
	windows := c.windows.Load()
	if windows == nil || c.life.uploads != nil {
		return
	}
	ctx, stop := context.WithCancel(context.WithoutCancel(ctx))
	done := make(chan struct{})
	go func() {
		defer close(done)
		windows.Run(ctx, windows.Refresh)
	}()
	c.life.uploads = &uploading{stop: stop, done: done}
}

// stopUploads ends the foreground's upload loop, if it runs, and waits for it to return until ctx ends. A pass it
// cuts short leaves each window as it stood: the server's work goes on apart from the upload, and the next upload
// joins it or reads its receipt. The caller has the turn.
func (c *Core) stopUploads(ctx context.Context) {
	u := c.life.uploads
	if u == nil {
		return
	}
	c.life.uploads = nil
	u.stop()
	select {
	case <-u.done:
	case <-ctx.Done():
	}
}

// uploadPass reads the server's state, then runs one pass of the memory windows for the chats it assigns, within ctx,
// away from the foreground, so no live upload waits for its summary, unless the core names no server. A read that
// fails leaves the chats the state the device holds assigns, which the pass uploads all the same; signed out, there is
// nothing to upload. It fails as the read or the pass does, unless ctx ended them: a pass that ran out of time did
// what it could, and the next catches up the rest.
func (c *Core) uploadPass(ctx context.Context) error {
	windows := c.windows.Load()
	if windows == nil {
		return nil
	}
	assigned, err := windows.Refresh(ctx)
	if errors.Is(err, coresync.ErrSignedOut) {
		err = nil
	}
	_, passed := windows.Pass(ctx, assigned, false)
	if err := errors.Join(err, passed); err != nil && ctx.Err() == nil {
		return fmt.Errorf("wake: upload the memory windows: %w", err)
	}
	return nil
}

// kickUploads starts the upload loop's next pass at once, and makes due each window a failed upload holds back, as
// when the device is back online.
func (c *Core) kickUploads() {
	if windows := c.windows.Load(); windows != nil {
		windows.Kick()
	}
}
