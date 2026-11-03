// Package core is the one Core per app process (RFC §5.1). The app creates it at process start through core/api's
// binding, and every method of the core API reaches it there.
package core

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync/atomic"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
)

// ErrNotStarted ends a call that needs what Start opens, made before Start.
var ErrNotStarted = errors.New("the core has not started")

// Core implements the core API.
type Core struct {
	// host is the app, which answers what only it can do: its keychain and its time zone. Sign-in is its first caller.
	host corev1.PlatformHostService
	// store is core.sqlite, which Start opens.
	store atomic.Pointer[store.Store]
}

var _ corev1.API = (*Core)(nil)

// New creates the process's core, which reaches the app through host.
func New(host corev1.PlatformHostService) *Core {
	return &Core{host: host}
}

// Start opens core.sqlite in the request's data directory, migrating it to this build's schema. The directory must
// exist. A second Start fails, so the process keeps one writer.
func (c *Core) Start(ctx context.Context, req *corev1.StartRequest) (*corev1.StartResponse, error) {
	s, err := store.Open(ctx, filepath.Join(req.GetDataDirectory(), "core.sqlite"))
	if err != nil {
		return nil, fmt.Errorf("start: %w", err)
	}
	if !c.store.CompareAndSwap(nil, s) {
		return nil, errors.Join(errors.New("start: the core has already started"), s.Close())
	}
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

// ObserveTimeline sends the complete first snapshot of the chat's window from core.sqlite, then its keyed changes as
// writes commit, until ctx ends.
func (c *Core) ObserveTimeline(ctx context.Context, req *corev1.ObserveTimelineRequest,
	send func(*corev1.ObserveTimelineResponse) error,
) error {
	s := c.store.Load()
	if s == nil {
		return ErrNotStarted
	}
	return s.ObserveTimeline(ctx, req, send)
}

// Send fails: the core holds no chat to write a pending row in.
func (c *Core) Send(context.Context, *corev1.SendRequest) (*corev1.SendResponse, error) {
	return nil, fmt.Errorf("send: %w", errors.ErrUnsupported)
}
