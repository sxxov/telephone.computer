package lifecycle

import (
	"context"
	"errors"
	"fmt"

	coresync "telephone.computer/core/sync"
)

// startWindowUploads starts the foreground's upload loop with ctx's values, unless it runs already or the core names no
// server. The loop reads the server's state for the chats it uploads (Sync.RefreshState). The caller has the turn.
func (l *Service) startWindowUploads(ctx context.Context) {
	if windows := l.windows.Load(); windows != nil {
		l.uploads.start(ctx, windows.Run)
	}
}

// uploadWindows reads the server's state, then runs one pass of the memory windows for the chats it assigns, within
// ctx, away from the foreground, so no live upload waits for its summary, unless the core names no server. A read that
// fails assigns nothing, so no pass runs on the state the device holds; signed out, there is nothing to upload. It
// fails as the read or the pass does, unless ctx ended them: a pass that ran out of time did what it could, and the
// next catches up the rest.
func (l *Service) uploadWindows(ctx context.Context) error {
	windows := l.windows.Load()
	if windows == nil {
		return nil
	}
	assigned, err := windows.RefreshState(ctx)
	switch {
	case errors.Is(err, coresync.ErrSignedOut):
		return nil
	case err == nil:
		_, err = windows.Pass(ctx, assigned, false)
	}
	if err != nil && ctx.Err() == nil {
		return fmt.Errorf("wake: upload the memory windows: %w", err)
	}
	return nil
}

// kickWindowUploads starts the upload loop's next pass at once, and makes due each window a failed upload holds back,
// as when the device is back online.
func (l *Service) kickWindowUploads() {
	if windows := l.windows.Load(); windows != nil {
		windows.KickRun()
	}
}
