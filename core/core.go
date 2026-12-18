// Package core is the on-device core that the iOS and Android apps call: the networks through mautrix bridgev2,
// core.sqlite, sync with the server and notifications. The apps only draw and call it.
//
// Each core API service is served from a package of its own (proposal 0030), and this package composes them: New
// makes the lifecycle, which owns what Start opens, and each other service over the lifecycle's reads, so the
// Services literal is the dependency graph. No service imports another, or this package.
package core

import (
	"context"
	"io"
	"net/http"
	"sync"

	"telephone.computer/core/account"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/chat"
	"telephone.computer/core/contact"
	"telephone.computer/core/inbox"
	"telephone.computer/core/lifecycle"
	"telephone.computer/core/message"
	"telephone.computer/core/push"
	"telephone.computer/core/session"
	"telephone.computer/core/suggestion"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// defaultLog installs the process's dependency logger before any bridge starts.
var defaultLog sync.Once

// logOutput is where every Core's allowlisted logger writes: nowhere in the apps; a test captures it.
var logOutput io.Writer = io.Discard

// Core is the one core per app process (RFC §5.1). The app creates it at process start through core/api's binding,
// and every method of the core API reaches it there, through Services. Its services are safe to call concurrently.
type Core struct {
	// Services is what core/api's Call and Subscribe dispatch to: each service's package, or the service's
	// Unimplemented stub where it has none.
	Services corev1.Services
	life     *lifecycle.Service
	links    *account.Service
}

// New creates the process's core, which reaches the app through host and makes its HTTP calls through transport:
// shared/direct's in the apps (core/api) and a strict stub in a test. The network is nil in a build without a network
// package. The first New installs the process's default logger, so Go's log package and slog reach os_log and logcat
// through it alone from then on.
func New(host corev1.PlatformHostService, transport http.RoundTripper, network *bridge.Network) *Core {
	log := logging.New(logOutput)
	defaultLog.Do(func() { logging.SetDefault(log) })
	// The push service reads what the lifecycle's Start opens, and the lifecycle hands it the challenges its Wake
	// receives, so the lifecycle's function reaches the service once both are made.
	var pushes *push.Service
	life := lifecycle.New(host, transport, network, log, func(ctx context.Context, challenge sensitive.Secret) error {
		return pushes.ProveToken(ctx, challenge)
	})
	pushes = push.New(life.LoadStore, life.LoadSync, log)
	links := account.New(life.LoadBridgeAndDatabase, life.LoadStore, life.ListNetworkNames, life.RestartBridge, log)
	return &Core{life: life, links: links, Services: corev1.Services{
		Account:      links,
		Inbox:        inbox.New(life.LoadStore, life.ListNetworkNames),
		Chat:         chat.New(host, life.LoadStore, life.LoadMatrix, life.LoadSync, life.ListNetworkNames, log),
		Contact:      contact.New(life.LoadStore, life.LoadBridge),
		Lifecycle:    life,
		Message:      message.New(life.LoadStore, life.LoadMatrix),
		Notification: corev1.UnimplementedNotificationService{},
		Push:         pushes,
		Session:      session.New(life.LoadSync, life.LoadDevKey, life.LoadIdentity, transport, log),
		Setup:        corev1.UnimplementedSetupService{},
		Suggestion:   suggestion.New(life.LoadSync),
	}}
}

// TrackLifecycleCall counts a call as the app sends it, before the call runs on a goroutine of its own, and returns the
// context to run it in (lifecycle's TrackLifecycleCall). core/api calls it as the app sends each call.
func (c *Core) TrackLifecycleCall(ctx context.Context, method string) context.Context {
	return c.life.TrackLifecycleCall(ctx, method)
}

// Close closes the lifecycle, which ends each link run under its turn, before it stops the bridge the runs use, and
// closes core.sqlite. The core takes no call after it.
func (c *Core) Close() error { return c.life.Close(c.links.Close) }
