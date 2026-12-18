// Package lifecycle serves LifecycleService, how the operating system reaches the core (RFC 5.6), and owns what its
// calls open and drive: the turn that runs them one at a time, the core.sqlite, bridge, Matrix side and memory windows
// Start opens, the foreground loops, Wake's passes and the network's probe. The other services read what Start opened
// through LoadStore, LoadBridge, LoadMatrix and ListNetworkNames, handed to them as function values, so none of them
// can make a lifecycle call.
package lifecycle

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"maunium.net/go/mautrix/bridgev2"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/doorbell"
	"telephone.computer/core/store"
	coresync "telephone.computer/core/sync"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// ErrNotStarted ends a call that needs what Start opens, made before Start.
var ErrNotStarted = errors.New("the core has not started")

const (
	// probeDeadline bounds Foreground's probes (RFC 5.6): a half-open socket answers nothing, and is reset after it.
	probeDeadline = 3 * time.Second
	// backgroundGrace is the longest the connections outlive Background, so a quick return to the app keeps them (RFC
	// 5.6). The OS's deadline cuts it shorter.
	backgroundGrace = 30 * time.Second
	// stopBound stands for the deadline an OS that states none would give Background: Android's ON_STOP (RFC 5.6).
	// The emulator's shortest freeze was 10 s after the app turned cached (leaving with HOME took over a minute).
	// Counting from receipt leaves time to disconnect before the freeze even when Foreground's probes hold the turn.
	// Its grace asks the host for a deadline the OS states at stopBound less twice deadlineMargin, a moment that must
	// stay after iOS states its time, which it does only after the move, so a change to either constant is measured
	// again on an iPhone.
	stopBound = 7 * time.Second
	// refreshFor is how long a refresh, a Wake with no doorbell, keeps every account connected (RFC 5.6), as bridgev2's
	// RunOnce does without an account, and how long a doorbell keeps its account connected when the account's connector
	// has no background sync, as RunOnce's fallback does. The OS's deadline cuts it shorter.
	refreshFor = 20 * time.Second
	// deadlineMargin is how long before the OS's deadline Background and Wake answer, so the OS never suspends the core
	// mid-call.
	deadlineMargin = time.Second
)

var (
	// errForeground ends a Background or Wake, waiting for its turn or running, when the app comes to the foreground.
	errForeground = errors.New("the app came to the foreground")
	// errBackgroundSync fails a Wake whose account's background sync failed rather than ran out of time. It carries none
	// of the connector's text, which may name accounts.
	errBackgroundSync = errors.New("wake: an account's background sync failed")
)

// Service is LifecycleService, and the core's state between the OS's lifecycle calls. A call has the turn for its
// whole run, so the core runs one at a time. Its methods are safe to call concurrently.
type Service struct {
	// UnimplementedLifecycleService fails each method Service does not define with errors.ErrUnsupported, so an app sees
	// the gap at once.
	corev1.UnimplementedLifecycleService
	// host is the app, which answers what only it can do: its keychain, its time zone and the background deadline its
	// OS states.
	host    corev1.PlatformHostService
	log     *slog.Logger
	network *bridge.Network
	// store is core.sqlite, which Start opens.
	store atomic.Pointer[store.Store]
	// bridge is the network's bridgev2 Bridge, whose accounts the lifecycle drives with bridgev2's own calls (RFC 5.6):
	// each account's client connects and disconnects, Wake runs the background sync of the account a doorbell names,
	// and a failed probe or a new network resets every connection. It is nil while the core links no network. Nothing
	// the bridge calls back, the Matrix side's handlers and the accounts' bridge states among them, makes or waits on a
	// lifecycle call: the lifecycle calls the bridge while it has its turn, so that call would wait on itself.
	bridge atomic.Pointer[loadedBridge]
	// matrix is the bridge's Matrix side, which keeps each chat's history (bridge.History) and holds each account's
	// sends while the lifecycle has it disconnected (holdOutbox): nil while bridge is, and for a bridge built over
	// another Matrix side.
	matrix atomic.Pointer[bridge.Connector]
	// directory is the data directory Start opened, under which RestartBridge opens the bridge again.
	directory string
	// extension is set in the extension's core (StartRequest.process): its bridge opens, and opens again, in bridgev2's
	// background mode (bridge.Open).
	extension bool
	// probe is the network package's liveness probe, which Foreground runs on each account, and which proves each new
	// connection before the outbox hands sends to it (wakeProvedOutboxes).
	probe bridge.Probe
	// awaitReconnect is the network package's wait for a reset's reconnect, before its probe (bridge.Network's
	// AwaitReconnect); nil for a network whose reset returns reconnected.
	awaitReconnect func(login *bridgev2.UserLogin, within time.Duration) error
	// findPushAccount takes the reference the core minted when it registered an account's push channel, which a doorbell
	// names. It is nil while the core registers no push channel.
	findPushAccount func(reference string) *bridgev2.UserLogin
	// proveToken echoes the challenge a challenge doorbell carried, which proves the app's push token to our server
	// (core/push's ProveToken).
	proveToken func(ctx context.Context, challenge sensitive.Secret) error
	// windows is the memory windows (core/sync), which the app's Start makes when it names our server; nil until then,
	// for a core that names none, and in the extension's core.
	windows   atomic.Pointer[coresync.Sync]
	transport http.RoundTripper
	// devKey is the local dev server's sign-in key Start held (StartRequest.dev_sign_in_key), which only a dev:* task
	// gives a build; nil until Start. It stays here, out of the server's client, so no answer of our server's carries
	// a secret's taint.
	devKey atomic.Pointer[string]
	// identity is the provider configuration Start held. A nil configuration leaves web sign-in unavailable.
	identity atomic.Pointer[corev1.ProviderClients]

	// turn holds a token while a lifecycle call runs. Foreground, NetworkChanged and Close wait for it as long as it
	// takes; Background and Wake only until their deadline, or until a Foreground the app sent after them ends them. It is
	// a channel, not a mutex, so a call can stop waiting, and a synctest bubble sees the wait.
	turn chan struct{}
	// foreground is set from Foreground until Background.
	foreground bool
	// connected is set while every account's client is connected: from the Foreground or refresh that connects them
	// until the Background, Wake or Close that disconnects them.
	connected bool
	// offline is set while the OS reports no usable network.
	offline bool
	// uploads runs the memory windows in the foreground. After cancellation the next upload joins server work or reads
	// its receipt.
	uploads foregroundLoop
	// searchRebuild advances the message search index while the core is in the foreground.
	searchRebuild foregroundLoop
	// passes counts the Wakes whose pass of the memory windows runs after their turn, so Close waits them out. A Wake
	// adds itself while it has the turn, and Close waits while it has it, so neither runs while the other does.
	passes sync.WaitGroup

	// sent guards what a Foreground changes as the app sends it, before it waits for its turn.
	sent struct {
		sync.Mutex
		// foregrounds counts the Foregrounds the app has sent. A Background or Wake sent before the latest ends at once,
		// whenever it runs.
		foregrounds uint64
		// stops ends each Background and Wake that waits for its turn or runs, keyed by the context it ends.
		stops map[context.Context]context.CancelCauseFunc
	}
}

// New makes the lifecycle of a core that reaches the app through host, our server through transport (shared/direct's,
// with no proxy, in the apps, and a strict stub in a test) and network, which is nil in a build without a network
// package, logs to log, and proves the app's push token through proveToken when a challenge doorbell wakes it. A
// Service made any other way takes no lifecycle call.
func New(host corev1.PlatformHostService, transport http.RoundTripper, network *bridge.Network,
	log *slog.Logger, proveToken func(ctx context.Context, challenge sensitive.Secret) error,
) *Service {
	l := &Service{host: host, transport: transport, log: log, network: network, proveToken: proveToken,
		turn: make(chan struct{}, 1)}
	if network != nil {
		l.probe = network.Probe
		l.awaitReconnect = network.AwaitReconnect
	}
	l.sent.stops = map[context.Context]context.CancelCauseFunc{}
	return l
}

// Start opens and migrates core.sqlite, and starts the configured network's bridge. The request's data directory must
// exist. A second Start fails. The app's Start marks unknown each send a dead process left claimed
// (store.ReconcileOutbox) before it opens the bridge, so before any network can answer. When the request names our
// server, the app's Start makes the memory windows, which the lifecycle runs. An app's Start that creates core.sqlite
// first takes the session token an earlier install left in the keychain (coresync.TakeLeftoverToken), and queues it
// on the memory windows (Sync.QueueLeftoverSignOut), whose Run signs it out after Start answers; a keychain that
// refuses fails Start before core.sqlite exists, so the next Start tries again. The extension's Start, a second
// process over the app's data directory, takes and changes nothing of the app's: no send, no token, no memory windows,
// no file, and its bridge runs no loop (bridge.Open's background). It fails, creating nothing, where the app's has not
// made core.sqlite yet. The request is trusted (RFC §8.3), its server's
// URL with it (coresync.NewClient).
func (l *Service) Start(ctx context.Context, req *corev1.StartRequest) (*corev1.StartResponse, error) {
	if !l.takeTurn(ctx) {
		return nil, ctx.Err()
	}
	defer l.returnTurn()
	if l.store.Load() != nil {
		return nil, errors.New("start: the core has already started")
	}
	extension := req.GetProcess() == corev1.ProcessKind_PROCESS_KIND_EXTENSION
	path := filepath.Join(req.GetDataDirectory(), "core.sqlite")
	// Open does not say whether it created the file. Any other answer than its absence, an unreadable directory's
	// included, keeps the session.
	var leftover string
	if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
		if extension {
			// A core.sqlite the extension made would read as an existing install to the app's next Start, which would
			// then keep the session an earlier install left.
			return nil, errors.New("start: the extension's core opens only a core.sqlite the app's has made")
		}
		leftover, err = coresync.TakeLeftoverToken(ctx, l.host)
		if err != nil {
			l.log.ErrorContext(ctx, "the session token an earlier install left could not be read and deleted",
				logging.Attr.LogErrClass(err))
			return nil, errors.New("start: the session token an earlier install left could not be read and deleted")
		}
	}
	s, err := store.Open(ctx, path)
	if err != nil {
		return nil, fmt.Errorf("start: %w", err)
	}
	if !extension {
		if err := s.ReconcileOutbox(ctx); err != nil {
			return nil, errors.Join(fmt.Errorf("start: reconcile sends: %w", err), s.Close())
		}
	}
	var client *coresync.Client
	if url := req.GetServerUrl(); url != "" && !extension {
		client = coresync.NewClient(l.transport, url, req.GetDevice(), l.host)
	}
	windows := coresync.New(s, client, l.host, l.log)
	if leftover != "" && client != nil {
		windows.QueueLeftoverSignOut(leftover)
	}
	l.devKey.Store(new(req.GetDevSignInKey()))
	if l.network != nil {
		l.directory, l.extension = req.GetDataDirectory(), extension
		if !extension {
			l.dropUnownedNetworkFile(ctx, s)
		}
		br, matrix, err := l.openBridge(ctx, s)
		if err != nil {
			l.log.ErrorContext(ctx, "the network bridge could not start", logging.Attr.LogErrClass(errors.Join(err, s.Close())))
			return nil, errors.New("start: the network bridge could not start")
		}
		// Before any service loads the Matrix side, so no send has staged a file yet; once per core, since a restart's
		// would take the file of a send that has staged it but not yet queued it, and in the app's alone, whose sends
		// they are.
		if !extension {
			matrix.SweepStaged(ctx)
		}
		l.bridge.Store(br)
		l.matrix.Store(matrix)
	}
	if client != nil {
		l.identity.Store(req.GetIdentity())
		l.windows.Store(windows)
	}
	l.store.Store(s)
	return &corev1.StartResponse{}, nil
}

// Close waits for the search rebuild, uploads and each Wake's pass, then calls closeLinks, which ends each account in
// progress (account's Close), all under the turn; then it stops the bridge it started, and closes core.sqlite. The core
// takes no call after it.
func (l *Service) Close(closeLinks func()) error {
	l.takeTurn(context.Background())
	defer l.returnTurn()
	l.searchRebuild.stop(context.Background())
	l.uploads.stop(context.Background())
	l.passes.Wait()
	closeLinks()
	if l.network != nil {
		l.matrix.Store(nil)
		if br := l.bridge.Swap(nil); br != nil {
			br.stop()
		}
		l.connected = false
	} else if l.connected {
		l.disconnectAccounts()
	}
	l.windows.Store(nil)
	if s := l.store.Swap(nil); s != nil {
		return s.Close()
	}
	return nil
}

// RestartBridge stops the network's bridge and opens it again over core.sqlite, as Start opened it, all under the
// turn. It unloads the bridge first, so a call in between gets ErrNotStarted and no link begins on the old one; then
// closeLinks ends each link in progress (account's Close), since a link runs on the bridge it began on. With drop, the
// network's file goes whole between the stop and the open (bridge.RemoveNetworkFile): what bridgev2 never deletes, its
// contacts' names among it, goes only so, and the bridge opens again over an empty file. A drop waits for the network's
// last account: while the bridge holds one, such as one a link ending just now linked, it loads the same bridge again
// and restarts nothing. Every service loads the bridge per call (LoadBridge, LoadMatrix), so the next call reaches the
// new one. The accounts the new bridge holds connect if the core had connected the old one's. It answers ErrNotStarted
// before Start, after Close and in a build without a network.
func (l *Service) RestartBridge(ctx context.Context, closeLinks func(), drop bool) error {
	if !l.takeTurn(ctx) {
		return ctx.Err()
	}
	defer l.returnTurn()
	s, old := l.store.Load(), l.bridge.Load()
	if s == nil || old == nil || l.network == nil {
		return ErrNotStarted
	}
	oldMatrix := l.matrix.Swap(nil)
	l.bridge.Store(nil)
	closeLinks()
	if drop && len(old.GetAllCachedUserLogins()) > 0 {
		l.bridge.Store(old)
		l.matrix.Store(oldMatrix)
		return nil
	}
	old.stop()
	var dropped error
	if drop {
		if err := bridge.RemoveNetworkFile(l.directory, l.network); err != nil {
			dropped = fmt.Errorf("restart: the network file was not removed: %w", err)
		}
	}
	br, matrix, err := l.openBridge(ctx, s)
	if err != nil {
		l.log.ErrorContext(ctx, "the network bridge could not start again", logging.Attr.LogErrClass(err))
		return errors.Join(dropped, errors.New("restart: the network bridge could not start"))
	}
	l.bridge.Store(br)
	l.matrix.Store(matrix)
	if l.connected {
		l.connectAccounts(context.WithoutCancel(ctx))
	}
	return dropped
}

// dropUnownedNetworkFile removes the network's file before the bridge opens over it when core.sqlite holds no account
// on the network, so a drop the last account's unlink began (RestartBridge) ends here when a kill cut it short or it
// failed, and the file a link canceled after it linked wrote goes too. A fresh install has no file to remove. A login
// whose first state had not reached core.sqlite when the app was killed goes with it, and is linked again. The caller
// has the turn.
func (l *Service) dropUnownedNetworkFile(ctx context.Context, s *store.Store) {
	logins, err := s.ListAccountLogins(ctx, l.network.Connector.GetName().NetworkID)
	if err == nil && len(logins) == 0 {
		err = bridge.RemoveNetworkFile(l.directory, l.network)
	}
	if err != nil {
		l.log.ErrorContext(ctx, "the network file no account owns was not removed", logging.Attr.LogErrClass(err))
	}
}

// openBridge opens the network's bridge over s, under the directory Start opened, for its caller to load. The caller
// has the turn.
func (l *Service) openBridge(ctx context.Context, s *store.Store) (*loadedBridge, *bridge.Connector, error) {
	br, matrix, db, err := bridge.Open(ctx, l.directory, s, l.network, l.extension, l.log)
	if err != nil {
		return nil, nil, err
	}
	return &loadedBridge{Bridge: br, database: db}, matrix, nil
}

type loadedBridge struct {
	*bridgev2.Bridge
	// database is the handle the core opened, paired with the bridge that closes it.
	database *sql.DB
}

// stop stops the bridge (bridge.Stop), then waits until the handle the core opened has no connection left to the
// network's file (store.AwaitNetworkReleased). The bridge closes the handle, but a goroutine that bridgev2 or the
// connector began and does not wait for can still be in a query or a connect on it. The file is free to go only once
// that connection closes: RestartBridge's drop removes it, and so may the next Start (dropUnownedNetworkFile).
func (b *loadedBridge) stop() {
	bridge.Stop(b.Bridge)
	store.AwaitNetworkReleased(b.database)
}

// ListNetworkNames returns each network the core runs, by its id, named by its connector (bridgev2's BridgeName): the
// one source of a network's name, which ships with the build. It is empty while the core links no network.
func (l *Service) ListNetworkNames() map[string]string {
	br := l.bridge.Load()
	if br == nil {
		return nil
	}
	name := br.Network.GetName()
	return map[string]string{name.NetworkID: name.DisplayName}
}

// LoadBridge returns the network's bridge, or ErrNotStarted while there is none: before Start, and in a build without
// a network.
func (l *Service) LoadBridge() (*bridgev2.Bridge, error) {
	br, _, err := l.LoadBridgeAndDatabase()
	return br, err
}

// LoadBridgeAndDatabase pairs the bridge with the handle the core opened so Unlink can checkpoint the network file.
func (l *Service) LoadBridgeAndDatabase() (*bridgev2.Bridge, *sql.DB, error) {
	br := l.bridge.Load()
	if br == nil {
		return nil, nil, ErrNotStarted
	}
	return br.Bridge, br.database, nil
}

// LoadStore returns core.sqlite, or ErrNotStarted before Start.
func (l *Service) LoadStore() (*store.Store, error) {
	if s := l.store.Load(); s != nil {
		return s, nil
	}
	return nil, ErrNotStarted
}

// LoadSync returns the memory windows, which hold the device's session and our server's client: ErrNotStarted before
// Start, and coresync.ErrNoServer after a Start that named no server or was the extension's.
func (l *Service) LoadSync() (*coresync.Sync, error) {
	// Start stores the windows before the store, so a store loaded first finds the windows, if any, already there.
	s := l.store.Load()
	if windows := l.windows.Load(); windows != nil {
		return windows, nil
	}
	if s == nil {
		return nil, ErrNotStarted
	}
	return nil, coresync.ErrNoServer
}

// LoadDevKey returns the local dev server's sign-in key Start held, "" before Start and in a build no dev:* task made.
func (l *Service) LoadDevKey() string {
	if key := l.devKey.Load(); key != nil {
		return *key
	}
	return ""
}

// LoadIdentity returns nil when there is no provider configuration from Start to offer web sign-in.
func (l *Service) LoadIdentity() *corev1.ProviderClients {
	return l.identity.Load()
}

// LoadMatrix returns the network's Matrix side, or ErrNotStarted while there is none, as LoadBridge.
func (l *Service) LoadMatrix() (*bridge.Connector, error) {
	if matrix := l.matrix.Load(); matrix != nil {
		return matrix, nil
	}
	return nil, ErrNotStarted
}

// sentKey keys a lifecycle call's context with the count of Foregrounds the app had sent when it sent the call, its
// own included.
type sentKey struct{}

// TrackLifecycleCall counts a call as the app sends it, before the call runs on a goroutine of its own, and returns the
// context to run it in. core/api calls it as the app sends each call. The lifecycle orders its calls by it, not by when
// each gets its turn: a Foreground ends every Background and Wake sent before it, waiting or running, even one that
// runs after it. A call made without TrackLifecycleCall counts as sent when it starts.
func (l *Service) TrackLifecycleCall(ctx context.Context, method string) context.Context {
	switch method {
	case corev1.LifecycleServiceForegroundProcedure,
		corev1.LifecycleServiceBackgroundProcedure,
		corev1.LifecycleServiceWakeProcedure:
		return context.WithValue(ctx, sentKey{}, l.countSentCall(method == corev1.LifecycleServiceForegroundProcedure))
	}
	return ctx
}

// countSentUnlessTracked returns the count of Foregrounds the app had sent when it sent the call ctx runs, its own
// included: as TrackLifecycleCall counted it, or counted now for a call made without TrackLifecycleCall.
func (l *Service) countSentUnlessTracked(ctx context.Context, foreground bool) uint64 {
	if n, ok := ctx.Value(sentKey{}).(uint64); ok {
		return n
	}
	return l.countSentCall(foreground)
}

// countSentCall returns the count of Foregrounds sent so far. A Foreground ends every Background and Wake sent before
// it, waiting for its turn or running, before it returns, so Foreground never waits one out. It ends them under the
// lock that checkEnded reads under, so none that takes the turn meanwhile runs.
func (l *Service) countSentCall(foreground bool) uint64 {
	l.sent.Lock()
	defer l.sent.Unlock()
	if foreground {
		l.sent.foregrounds++
		for _, stop := range l.sent.stops {
			stop(errForeground)
		}
	}
	return l.sent.foregrounds
}

// takeTurn waits for the turn until ctx ends. A free turn is taken even once ctx has ended, so a Background whose
// deadline has passed still disconnects.
func (l *Service) takeTurn(ctx context.Context) bool {
	select {
	case l.turn <- struct{}{}:
		return true
	default:
	}
	select {
	case l.turn <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}

func (l *Service) returnTurn() { <-l.turn }

// Foreground ends every Background and Wake sent before it. It starts the upload loop of the memory windows, which
// runs until the next Background (Sync.Run), and asks our server for the suggestions of each timeline a screen
// observes (Sync.RefreshReplies). It connects every account if they are not connected; otherwise it probes
// every account at once, each within probeDeadline, and resets every connection at once if a probe fails or runs out.
// Each account's waiting sends go once its connection is proved: by the probe that passed, or by a probe of the new
// connection (wakeProvedOutboxes), within probeDeadline of the connect, or within what is left of the failed probe's
// deadline after a reset: Android sends ON_STOP's Background only once Foreground answers, and stopBound leaves room
// for one probe ahead of it. It returns once every probe has passed or the reset is done. While the OS reports no
// network it probes nothing: NetworkChanged resets the connections once the network returns.
func (l *Service) Foreground(ctx context.Context, _ *corev1.ForegroundRequest) (*corev1.ForegroundResponse, error) {
	l.countSentUnlessTracked(ctx, true)
	l.takeTurn(context.Background())
	defer l.returnTurn()
	l.foreground = true
	l.startWindowUploads(ctx)
	l.refreshReplies(ctx)
	l.startSearchRebuild(ctx)
	probesEnd := time.Now().Add(probeDeadline)
	switch {
	case !l.connected:
		l.connected = true
		// A connection lives, and reconnects, on its own after Foreground answers, so it keeps ctx's values alone.
		l.connectAccounts(context.WithoutCancel(ctx))
		l.wakeProvedOutboxes(ctx, time.Now().Add(probeDeadline))
	case l.offline:
		// NetworkChanged resets the connections, and wakes the sends, once the network returns.
	case l.probeAccounts(ctx, probesEnd):
		l.resetConnectionsThenWakeOutboxes(ctx, probesEnd)
	default:
		l.visitAccounts(func(ul *bridgev2.UserLogin) { l.wakeOutbox(ctx, ul) })
	}
	return &corev1.ForegroundResponse{}, nil
}

// probeAccounts probes every account at once, each until the probes' deadline, and reports whether one failed or ran
// out. The first failure ends the other probes, since the reset that follows replaces every connection. With no bridge
// there is no account, so none fails.
func (l *Service) probeAccounts(ctx context.Context, deadline time.Time) bool {
	if l.probe == nil {
		return false
	}
	ctx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()
	var failed atomic.Bool
	l.visitAccounts(func(ul *bridgev2.UserLogin) {
		if l.probe(ctx, ul) != nil {
			failed.Store(true)
			cancel()
		}
	})
	return failed.Load()
}

// Background cancels the search rebuild and memory uploads, waiting until deadlineMargin before the request's
// deadline. Away from the foreground a suspended app plans nothing, and a Wake uploads instead. Then it keeps the
// connections for its grace, backgroundGrace, ending by then too, so a quick return to the app keeps them; then it
// disconnects every account and returns. A Background without a deadline, which an OS that states none as the app
// leaves sends, ends by stopBound instead, unless the host states a deadline when its grace asks
// (waitToReadStatedDeadline): iOS states its time only after the move. Foreground ends the grace early, and the
// connections stay; a Background sent before the latest Foreground does nothing, as does one whose deadline passes
// while it waits for its turn.
func (l *Service) Background(ctx context.Context, req *corev1.BackgroundRequest) (*corev1.BackgroundResponse, error) {
	sent := l.countSentUnlessTracked(ctx, false)
	deadline := time.Now().Add(stopBound)
	stated := req.GetDeadline() != nil
	if stated {
		deadline = req.GetDeadline().AsTime()
	}
	ctx, end := l.makePreemptible(ctx, sent)
	defer end()
	bounded, cancel := context.WithDeadline(ctx, deadline.Add(-deadlineMargin))
	defer cancel()
	if !l.takeTurn(bounded) {
		return &corev1.BackgroundResponse{}, nil
	}
	defer l.returnTurn()
	if l.isForegrounded(ctx) {
		return &corev1.BackgroundResponse{}, nil
	}
	l.foreground = false
	l.searchRebuild.stop(bounded)
	l.uploads.stop(bounded)
	if !l.connected {
		return &corev1.BackgroundResponse{}, nil
	}
	graceEnds := time.Now().Add(backgroundGrace)
	if !stated {
		deadline = l.waitToReadStatedDeadline(bounded, deadline)
	}
	// What follows the read runs under the deadline in force after it, never under bounded, which may have ended.
	held, cancelHeld := context.WithDeadline(ctx, deadline.Add(-deadlineMargin))
	defer cancelHeld()
	l.holdConnections(held, time.Until(graceEnds))
	return &corev1.BackgroundResponse{}, nil
}

// waitToReadStatedDeadline waits until twice deadlineMargin before bound, then asks the host for the deadline the OS
// states by then, and returns it, or bound when the OS states none, the read fails, or ctx ends first.
// ctx ends deadlineMargin before bound, so the read never delays the disconnect bound calls for, and a Foreground ends
// ctx, and with it the read, at once (hostCall abandons it). The caller holds the turn, but no lock Call takes: iOS
// answers on its main thread, which hands a Foreground over through l.sent's lock.
func (l *Service) waitToReadStatedDeadline(ctx context.Context, bound time.Time) time.Time {
	untilAsk, cancel := context.WithDeadline(ctx, bound.Add(-2*deadlineMargin))
	<-untilAsk.Done()
	cancel()
	res, err := l.host.ReadBackgroundDeadline(ctx, &corev1.ReadBackgroundDeadlineRequest{})
	if err != nil || res.GetDeadline() == nil {
		return bound
	}
	return res.GetDeadline().AsTime()
}

// Wake runs one bounded pass while the app is away, and returns deadlineMargin before the request's deadline at the
// latest. A doorbell runs the background sync of the one account it names, with nothing of the doorbell, or connects
// that account for refreshFor when its connector has no background sync (runBackgroundSync), and runs nothing when it
// names no account the core knows: running another account would show its network that the two accounts are linked. A
// refresh, which has no doorbell, connects every account for refreshFor and then disconnects them; it runs no
// background sync, which would read a doorbell. In the foreground Wake does nothing. Outside it the core trusts no
// connection, since its timers stop while the OS suspends it, so an account still marked connected is disconnected
// first: a connected client refuses to connect again. Once that is done, Wake gives the turn back and runs one pass of
// the memory windows in the time left: it plans what arrived and uploads what is due, with no live upload waiting for
// its summary. The pass calls the host and our server, so it runs outside the turn, and no lifecycle call waits on
// them. Foreground ends a pass at once, and a refresh's connections stay. A Wake sent before the latest Foreground does
// nothing, as does one whose deadline is missing, has passed, or passes while it waits for its turn.
//
// A challenge doorbell only echoes its challenge (proveToken), in any state, with or without a deadline: it answers
// the app's SetPushToken, so it comes while the app runs, often in the foreground. It connects nothing and touches no
// connection, so it takes no turn, and no Foreground ends it. Our server's doorbell, which names no account, also asks
// for the suggestions of each timeline a screen observes: in the foreground, where nothing else of Wake runs, once the
// memory windows have read the state again (Sync.RingReplies), apart from the call; away from it, after the pass, whose
// read of the state it follows, and generating nothing (Sync.FetchReplies).
func (l *Service) Wake(ctx context.Context, req *corev1.WakeRequest) (*corev1.WakeResponse, error) {
	account, challenge, params, refused := doorbell.Decode(sensitive.NewIdentifier(req.GetDoorbell()))
	if refused == nil && challenge.CountBytes() > 0 {
		if err := l.proveToken(ctx, challenge); err != nil {
			return nil, err
		}
		return &corev1.WakeResponse{}, nil
	}
	deadline := req.GetDeadline()
	if deadline == nil {
		return &corev1.WakeResponse{}, nil
	}
	sent := l.countSentUnlessTracked(ctx, false)
	ctx, end := l.makePreemptible(ctx, sent)
	defer end()
	ctx, cancel := context.WithDeadline(ctx, deadline.AsTime().Add(-deadlineMargin))
	defer cancel()
	serverDoorbell := refused == nil && params != nil && account == ""
	synced, woke := l.runWakeTurn(ctx, account, params, refused, serverDoorbell)
	if !woke {
		return &corev1.WakeResponse{}, nil
	}
	defer l.passes.Done()
	// What arrived before a background sync failed is planned and uploaded all the same.
	if err := errors.Join(synced, l.uploadWindows(ctx)); err != nil {
		return nil, err
	}
	if serverDoorbell {
		l.fetchRepliesWithin(ctx)
	}
	return &corev1.WakeResponse{}, nil
}

// runWakeTurn runs what Wake does under the turn for the account and params the doorbell names, or for the doorbell's
// refusal, and reports whether the Wake runs, which it counts in passes for the pass that follows the turn,
// with the refusal or the background sync's failure, if its doorbell's account had one. In the foreground it runs
// nothing, but answers our server's own doorbell apart (ringReplies).
func (l *Service) runWakeTurn(ctx context.Context, account string,
	params *bridgev2.ConnectBackgroundParams, refused error, serverDoorbell bool,
) (synced error, woke bool) {
	if !l.takeTurn(ctx) {
		return nil, false
	}
	defer l.returnTurn()
	if l.foreground && serverDoorbell && l.checkEnded(ctx) == nil {
		l.ringReplies(ctx)
	}
	if l.foreground || l.checkEnded(ctx) != nil {
		return nil, false
	}
	if l.connected {
		l.disconnectAccounts()
	}
	l.passes.Add(1)
	if refused != nil {
		return refused, true
	}
	if params == nil {
		l.connected = true
		// The connections end when holdConnections disconnects them, so they keep ctx's values alone.
		l.connectAccounts(context.WithoutCancel(ctx))
		l.wakeProvedOutboxes(ctx, time.Now().Add(probeDeadline))
		l.holdConnections(ctx, refreshFor)
		return nil, true
	}
	if ul := l.findDoorbellAccount(account); ul != nil {
		// The pass's connection ends with it, so the outbox holds the account's sends again after it.
		l.releaseOutbox(ul)
		defer l.holdOutbox(ul)
		return runBackgroundSync(ctx, ul, params), true
	}
	return nil, true
}

func (l *Service) findDoorbellAccount(reference string) *bridgev2.UserLogin {
	if l.findPushAccount == nil || reference == "" {
		return nil
	}
	return l.findPushAccount(reference)
}

// runBackgroundSync runs ul's background sync with the params doorbell.Decode gave, as bridgev2's RunOnce runs an
// account's. A connector with no background sync has its account connected for at most refreshFor instead, as RunOnce's
// fallback does, and then disconnected, even when a Foreground ends the pass: that Foreground then connects every
// account.
func runBackgroundSync(ctx context.Context, ul *bridgev2.UserLogin, params *bridgev2.ConnectBackgroundParams) error {
	ctx = ul.Log.WithContext(ctx)
	client, ok := ul.Client.(bridgev2.BackgroundSyncingNetworkAPI)
	if !ok {
		ul.Client.Connect(context.WithoutCancel(ctx))
		held, cancel := context.WithTimeout(ctx, refreshFor)
		defer cancel()
		<-held.Done()
		ul.Client.Disconnect()
		return nil
	}
	// A pass that ran out of time did what it could, and the next catches up the rest.
	if client.ConnectBackground(ctx, params) != nil && ctx.Err() == nil {
		return errBackgroundSync
	}
	return nil
}

// holdConnections keeps the connections for at most d, ending when ctx does, then disconnects every account, unless the
// app came to the foreground: then the connections stay. The caller has the turn.
func (l *Service) holdConnections(ctx context.Context, d time.Duration) {
	held, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	<-held.Done()
	if !l.isForegrounded(ctx) {
		l.disconnectAccounts()
	}
}

// checkEnded returns why the call ctx runs has ended, or nil while it runs; ctx is, or descends from, the one
// makePreemptible made, whose cause its children pass on. It waits out a Foreground that is ending calls: a call that
// Foreground ends first can hand the turn to one it has yet to end, and this is how the call that takes it finds out.
func (l *Service) checkEnded(ctx context.Context) error {
	l.sent.Lock()
	defer l.sent.Unlock()
	return context.Cause(ctx)
}

// isForegrounded reports whether a Foreground ended the call ctx runs, as checkEnded reads it.
func (l *Service) isForegrounded(ctx context.Context) bool {
	return errors.Is(l.checkEnded(ctx), errForeground)
}

// makePreemptible lets a Foreground end ctx with errForeground, while the call waits for its turn or runs: at once when
// the app sent a Foreground after it sent this call, of which sent is the count (countSentUnlessTracked). It sets no
// deadline: the caller bounds what it runs under a child, which the Foreground ends too, since a Background's bound can
// move once it has begun. The caller calls end once its run is over.
func (l *Service) makePreemptible(ctx context.Context, sent uint64) (_ context.Context, end func()) {
	ctx, stop := context.WithCancelCause(ctx)
	l.sent.Lock()
	defer l.sent.Unlock()
	if l.sent.foregrounds > sent {
		stop(errForeground)
	} else {
		l.sent.stops[ctx] = stop
	}
	return ctx, func() {
		l.sent.Lock()
		delete(l.sent.stops, ctx)
		l.sent.Unlock()
		stop(nil)
	}
}

// NetworkChanged records the device's connectivity. Offline, the outbox holds every account's sends, which a connection
// with no network would fail. Back online in the foreground, it resets every connection at once, since a connection
// made on the old network is dead, and the sends go once the new connections are proved within probeDeadline
// (resetConnectionsThenWakeOutboxes); and it kicks the upload loop: each window a failed upload holds back uploads at
// once.
func (l *Service) NetworkChanged(ctx context.Context, req *corev1.NetworkChangedRequest,
) (*corev1.NetworkChangedResponse, error) {
	l.takeTurn(context.Background())
	defer l.returnTurn()
	l.offline = !req.GetOnline()
	if l.offline {
		l.visitAccounts(l.holdOutbox)
	}
	if req.GetOnline() && l.foreground {
		l.resetConnectionsThenWakeOutboxes(ctx, time.Now().Add(probeDeadline))
		l.kickWindowUploads()
	}
	return &corev1.NetworkChangedResponse{}, nil
}

// resetConnectionsThenWakeOutboxes resets every connection at once and wakes the outbox of each account whose new
// connection is proved by deadline (wakeProvedOutboxes): the outbox held the sends of an account parked while it was
// offline or disconnected, and no state the reset reports lets them go. The caller has the turn.
func (l *Service) resetConnectionsThenWakeOutboxes(ctx context.Context, deadline time.Time) {
	br := l.bridge.Load()
	if br == nil {
		return
	}
	br.ResetNetworkConnections()
	l.wakeProvedOutboxes(ctx, deadline)
}

// wakeProvedOutboxes proves each account's new connection by deadline, and hands the waiting sends of each that passes
// to it (wakeOutbox). A proof waits for the network's own reconnect first (awaitReconnect), since a reset returns
// before it, then probes: a probe that passes after the old socket closed has proved the new one. An account that
// fails keeps its sends until a later proof or its next Connect. With no outbox, while the OS reports no network, or
// once the deadline has passed, it proves nothing. The caller has the turn.
func (l *Service) wakeProvedOutboxes(ctx context.Context, deadline time.Time) {
	if l.matrix.Load() == nil || l.probe == nil || l.offline || !time.Now().Before(deadline) {
		return
	}
	proving, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()
	l.visitAccounts(func(ul *bridgev2.UserLogin) {
		if (l.awaitReconnect != nil && l.awaitReconnect(ul, time.Until(deadline)) != nil) || l.probe(proving, ul) != nil {
			return
		}
		l.wakeOutbox(ctx, ul)
	})
}

// connectAccounts connects as bridgev2's StartLogins does, but starts no backfill queue: StartLogins starts another on
// every call. Each account's sends go once its connection reports itself up (releaseOutbox). The caller has the turn.
func (l *Service) connectAccounts(ctx context.Context) {
	l.visitAccounts(func(ul *bridgev2.UserLogin) {
		l.releaseOutbox(ul)
		ul.Client.Connect(ul.Log.WithContext(ctx))
	})
}

// disconnectAccounts calls each account's client, never UserLogin.Disconnect, which disconnects an account once in its
// life, so the next Background would leave it connected. The outbox holds each account's sends first, until it
// connects again (releaseOutbox). The caller has the turn.
func (l *Service) disconnectAccounts() {
	l.connected = false
	l.visitAccounts(func(ul *bridgev2.UserLogin) {
		l.holdOutbox(ul)
		ul.Client.Disconnect()
	})
}

// holdOutbox holds ul's sends in the outbox as the lifecycle ends a connection of ul's (bridge.Connector's
// HoldOutbox): a client the lifecycle disconnects reports no state, and fails a send it is handed. A bridge over another
// Matrix side holds no outbox.
func (l *Service) holdOutbox(ul *bridgev2.UserLogin) {
	if matrix := l.matrix.Load(); matrix != nil {
		matrix.HoldOutbox(ul.ID)
	}
}

// releaseOutbox lets ul's sends go once ul reports itself connected, as the lifecycle opens a connection of ul's
// (bridge.Connector's ReleaseOutbox). A bridge over another Matrix side holds no outbox.
func (l *Service) releaseOutbox(ul *bridgev2.UserLogin) {
	if matrix := l.matrix.Load(); matrix != nil {
		matrix.ReleaseOutbox(ul.ID)
	}
}

// wakeOutbox lets go the outbox's hold on ul and hands ul's waiting sends over (bridge.Connector's WakeOutbox), once
// the lifecycle has proved ul connected. A bridge over another Matrix side holds no outbox.
func (l *Service) wakeOutbox(ctx context.Context, ul *bridgev2.UserLogin) {
	matrix := l.matrix.Load()
	if matrix == nil {
		return
	}
	if err := matrix.WakeOutbox(ctx, ul.ID); err != nil {
		l.log.ErrorContext(ctx, "waiting sends could not be woken", logging.Attr.LogErrClass(err))
	}
}

// visitAccounts runs fn on every account at once, and returns when every run has. With no bridge there is no account.
func (l *Service) visitAccounts(fn func(*bridgev2.UserLogin)) {
	br := l.bridge.Load()
	if br == nil {
		return
	}
	var wg sync.WaitGroup
	for _, ul := range br.GetAllCachedUserLogins() {
		wg.Go(func() { fn(ul) })
	}
	wg.Wait()
}
