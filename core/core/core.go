// Package core is the one Core per app process (RFC §5.1). The app creates it at process start through core/api's
// binding, and every method of the core API reaches it there.
package core

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"sync/atomic"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/direct"
)

// ErrNotStarted ends a call that needs what Start opens, made before Start.
var ErrNotStarted = errors.New("the core has not started")

// Core implements the core API. Its methods are safe to call concurrently.
type Core struct {
	// UnimplementedAPI fails each method whose machinery is not built yet with errors.ErrUnsupported, so an app sees
	// the gap at once; each method gains its own definition here when its machinery lands.
	corev1.UnimplementedAPI
	// host is the app, which answers what only it can do: its keychain and its time zone. Sign-in is its first caller.
	host corev1.PlatformHostService
	// store is core.sqlite, which Start opens.
	store atomic.Pointer[store.Store]
	// bridge is the network's bridgev2 Bridge, whose logins the lifecycle drives with bridgev2's own calls (RFC 5.6):
	// each login's client connects and disconnects, Wake runs the background sync of the login a doorbell names, and a
	// failed probe or a new network resets every connection. It is nil while the core links no network. Nothing the
	// bridge calls back, the Matrix side's handlers and the logins' bridge states among them, makes or waits on a
	// lifecycle call: the lifecycle calls the bridge while it has its turn, so that call would wait on itself.
	bridge *bridgev2.Bridge
	// probe is the network package's liveness probe, which Foreground runs on each login.
	probe probe
	// named finds the login a doorbell names, by the reference the core minted when it registered that login's push
	// channel, or returns nil. It is nil while the core registers no push channel, so no doorbell names a login the core
	// knows. A doorbell names a login, and the content analyzer judges only content, so nothing but this rule keeps it
	// out of logs: the core only looks a doorbell up here and passes it to ConnectBackground as RawData, never to fmt,
	// a log or an error.
	named func(doorbell string) *bridgev2.UserLogin
	// windows is the memory windows (core/sync), which Start makes when the app names our server; nil until then, and
	// for a core that names none.
	windows atomic.Pointer[coresync.Sync]
	// transport carries the core's calls to our server: shared/direct's, with no proxy, or a test's strict stub.
	transport http.RoundTripper
	// assigned lists, by chat key, the chats assigned to an active Space of the user's, whose new messages the memory
	// windows plan. It is nil until the core keeps the server's state (GetState), so no window is planned.
	assigned func() []string
	life     lifecycle
}

var _ corev1.API = (*Core)(nil)

// New creates the process's core, which reaches the app through host. A Core made any other way takes no lifecycle
// call.
func New(host corev1.PlatformHostService) *Core {
	c := &Core{host: host, transport: direct.Transport()}
	c.life.turn = make(chan struct{}, 1)
	c.life.sent.stops = map[context.Context]context.CancelCauseFunc{}
	return c
}

// Start opens core.sqlite in the request's data directory, migrating it to this build's schema. The directory must
// exist. A second Start fails, so the process keeps one writer. When the request names our server, Start makes the
// memory windows, which upload to it; the lifecycle runs them. A server the core may not call (coresync.NewClient)
// fails Start before it opens anything.
func (c *Core) Start(ctx context.Context, req *corev1.StartRequest) (*corev1.StartResponse, error) {
	var client *coresync.Client
	if url := req.GetServerUrl(); url != "" {
		var err error
		if client, err = coresync.NewClient(c.transport, url, c.host); err != nil {
			return nil, fmt.Errorf("start: %w", err)
		}
	}
	s, err := store.Open(ctx, filepath.Join(req.GetDataDirectory(), "core.sqlite"))
	if err != nil {
		return nil, fmt.Errorf("start: %w", err)
	}
	if !c.store.CompareAndSwap(nil, s) {
		return nil, errors.Join(errors.New("start: the core has already started"), s.Close())
	}
	if client != nil {
		c.windows.Store(coresync.New(s, client, c.host))
	}
	return &corev1.StartResponse{}, nil
}

// chats is what assigned lists, or none.
func (c *Core) chats() []string {
	if c.assigned == nil {
		return nil
	}
	return c.assigned()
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
