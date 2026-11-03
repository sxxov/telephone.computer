// Package core is the one Core per app process (RFC §5.1). The app creates it at process start through core/api's
// binding, and every method of the core API reaches it there.
package core

import (
	"context"
	"errors"
	"fmt"

	corev1 "telephone.computer/core/api/gen/core/v1"
)

// Core implements the core API.
type Core struct{}

var _ corev1.API = (*Core)(nil)

// New creates the process's core.
func New() *Core {
	return &Core{}
}

// Start opens the core.
func (c *Core) Start(context.Context, *corev1.StartRequest) (*corev1.StartResponse, error) {
	return &corev1.StartResponse{}, nil
}

// Foreground has no login to probe.
func (c *Core) Foreground(context.Context, *corev1.ForegroundRequest) (*corev1.ForegroundResponse, error) {
	return &corev1.ForegroundResponse{}, nil
}

// Background has no outbox to flush.
func (c *Core) Background(context.Context, *corev1.BackgroundRequest) (*corev1.BackgroundResponse, error) {
	return &corev1.BackgroundResponse{}, nil
}

// Wake has nothing to catch up on, so it returns at once.
func (c *Core) Wake(context.Context, *corev1.WakeRequest) (*corev1.WakeResponse, error) {
	return &corev1.WakeResponse{}, nil
}

// NetworkChanged has no connection to remake.
func (c *Core) NetworkChanged(context.Context, *corev1.NetworkChangedRequest) (*corev1.NetworkChangedResponse, error) {
	return &corev1.NetworkChangedResponse{}, nil
}

// ObserveTimeline sends the chat's complete first snapshot, then waits for changes until ctx ends. The core holds no
// rows, so the snapshot is empty and no change follows.
func (c *Core) ObserveTimeline(ctx context.Context, _ *corev1.ObserveTimelineRequest,
	send func(*corev1.ObserveTimelineResponse) error,
) error {
	if err := send(&corev1.ObserveTimelineResponse{Snapshot: true}); err != nil {
		return err
	}
	<-ctx.Done()
	return nil
}

// Send fails: the core holds no chat to write a pending row in.
func (c *Core) Send(context.Context, *corev1.SendRequest) (*corev1.SendResponse, error) {
	return nil, fmt.Errorf("send: %w", errors.ErrUnsupported)
}
