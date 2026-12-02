// Package core is the one Core per app process (RFC §5.1). The app creates it at process start through core/api's
// binding, and every method of the core API reaches it there.
package core

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"path/filepath"
	"sync"
	"sync/atomic"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/core/account"
	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/chat"
	"telephone.computer/core/contact"
	"telephone.computer/core/inbox"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/logging"
)

// ErrNotStarted ends a call that needs what Start opens, made before Start.
var ErrNotStarted = errors.New("the core has not started")

// defaultLog installs the process's dependency logger before any bridge starts.
var defaultLog sync.Once

// logOutput is where every Core's allowlisted logger writes: nowhere in the apps; a test captures it.
var logOutput io.Writer = io.Discard

// Core implements the core API. Its methods are safe to call concurrently.
type Core struct {
	// The stubs fail each method Core does not define with errors.ErrUnsupported, so an app sees the gap at once.
	corev1.UnimplementedLifecycleService
	corev1.UnimplementedMessageService
	corev1.UnimplementedSuggestionService
	// Services is what Call and Subscribe dispatch to: every service, served from this Core.
	Services corev1.Services
	// host is the app, which answers what only it can do: its keychain and its time zone. Sign-in is its first caller.
	host    corev1.PlatformHostService
	log     *slog.Logger
	network *bridge.Network
	// store is core.sqlite, which Start opens.
	store atomic.Pointer[store.Store]
	// bridge is the network's bridgev2 Bridge, whose logins the lifecycle drives with bridgev2's own calls (RFC 5.6):
	// each login's client connects and disconnects, Wake runs the background sync of the login a doorbell names, and a
	// failed probe or a new network resets every connection. It is nil while the core links no network. Nothing the
	// bridge calls back, the Matrix side's handlers and the logins' bridge states among them, makes or waits on a
	// lifecycle call: the lifecycle calls the bridge while it has its turn, so that call would wait on itself.
	bridge atomic.Pointer[bridgev2.Bridge]
	// matrix is the bridge's Matrix side, which keeps each chat's history (bridge.History): nil while bridge is.
	matrix atomic.Pointer[bridge.Connector]
	// probe is the network package's liveness probe, which Foreground runs on each login.
	probe bridge.Probe
	// named finds the login a doorbell names, by the reference the core minted when it registered that login's push
	// channel, or returns nil. It is nil while the core registers no push channel.
	named func(reference string) *bridgev2.UserLogin
	// windows is the memory windows (core/sync), which Start makes when the app names our server; nil until then, and
	// for a core that names none.
	windows atomic.Pointer[coresync.Sync]
	// transport carries the core's calls to our server: the one New was given.
	transport http.RoundTripper
	life      lifecycle
	// links serves AccountService.
	links *account.Service
}

// New creates the process's core, which reaches the app through host and our server through transport: shared/direct's,
// with no proxy, in the apps (core/api), and a strict stub in a test. The network is nil in a build without a network
// package. A Core made any other way takes no lifecycle call. The first New installs the process's default logger, so
// Go's log package and slog reach os_log and logcat through it alone from then on.
func New(host corev1.PlatformHostService, transport http.RoundTripper, network *bridge.Network) *Core {
	c := &Core{host: host, transport: transport, log: logging.New(logOutput), network: network}
	defaultLog.Do(func() { logging.SetDefault(c.log) })
	if network != nil {
		c.probe = network.Probe
	}
	c.life.turn = make(chan struct{}, 1)
	c.life.sent.stops = map[context.Context]context.CancelCauseFunc{}
	c.links = account.New(c.loadBridge, c.log)
	c.Services = corev1.Services{Account: c.links, Inbox: inbox.New(c.loadStore, c.listNetworkNames),
		Chat: chat.New(host, c.loadStore, c.loadMatrix, c.listNetworkNames), Contact: contact.New(c.loadStore, c.loadBridge),
		Lifecycle: c, Message: c, Suggestion: c}
	return c
}

// Start opens and migrates core.sqlite, and starts the configured network's
// bridge. The request's data directory must exist. A second Start fails. When the request names our server, Start
// makes the memory windows, which the lifecycle runs. The request is trusted (RFC §8.3), its server's URL with it
// (coresync.NewClient).
func (c *Core) Start(ctx context.Context, req *corev1.StartRequest) (*corev1.StartResponse, error) {
	if !c.life.enter(ctx) {
		return nil, ctx.Err()
	}
	defer c.life.leave()
	if c.store.Load() != nil {
		return nil, errors.New("start: the core has already started")
	}
	s, err := store.Open(ctx, filepath.Join(req.GetDataDirectory(), "core.sqlite"))
	if err != nil {
		return nil, fmt.Errorf("start: %w", err)
	}
	if c.network != nil {
		br, matrix, err := bridge.Open(ctx, req.GetDataDirectory(), s, c.network, c.log)
		if err != nil {
			c.log.ErrorContext(ctx, "the network bridge could not start", logging.Attr.LogErrClass(errors.Join(err, s.Close())))
			return nil, errors.New("start: the network bridge could not start")
		}
		c.bridge.Store(br)
		c.matrix.Store(matrix)
	}
	if url := req.GetServerUrl(); url != "" {
		c.windows.Store(coresync.New(s, coresync.NewClient(c.transport, url, c.host), c.host))
	}
	c.store.Store(s)
	return &corev1.StartResponse{}, nil
}

// Close waits for the search rebuild, uploads and each Wake's pass, cancels each login in progress, stops the bridge it
// started, and closes core.sqlite. The core takes no call after it.
func (c *Core) Close() error {
	c.life.enter(context.Background())
	defer c.life.leave()
	c.life.searchRebuild.stop(context.Background())
	c.life.uploads.stop(context.Background())
	c.life.passes.Wait()
	c.links.Close()
	if c.network != nil {
		c.matrix.Store(nil)
		if br := c.bridge.Swap(nil); br != nil {
			bridge.Stop(br)
		}
		c.life.connected = false
	} else if c.life.connected {
		c.disconnectLifecycle()
	}
	c.windows.Store(nil)
	if s := c.store.Swap(nil); s != nil {
		return s.Close()
	}
	return nil
}

// listNetworkNames returns each network the core runs, by its id, named by its connector (bridgev2's BridgeName): the
// one source of a network's name, which ships with the build. It is empty while the core links no network.
func (c *Core) listNetworkNames() map[string]string {
	br := c.bridge.Load()
	if br == nil {
		return nil
	}
	name := br.Network.GetName()
	return map[string]string{name.NetworkID: name.DisplayName}
}

// loadBridge returns the network's bridge, or ErrNotStarted while there is none: before Start, and in a build without
// a network.
func (c *Core) loadBridge() (*bridgev2.Bridge, error) {
	br := c.bridge.Load()
	if br == nil {
		return nil, ErrNotStarted
	}
	return br, nil
}

// loadStore returns core.sqlite, or ErrNotStarted before Start.
func (c *Core) loadStore() (*store.Store, error) {
	if s := c.store.Load(); s != nil {
		return s, nil
	}
	return nil, ErrNotStarted
}

// loadMatrix returns the network's Matrix side, or ErrNotStarted while there is none, as loadBridge.
func (c *Core) loadMatrix() (*bridge.Connector, error) {
	if matrix := c.matrix.Load(); matrix != nil {
		return matrix, nil
	}
	return nil, ErrNotStarted
}
