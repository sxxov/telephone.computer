// Package sync is the device's sync service (target §10): it owns the
// upload locks, plans windows from the local database, keeps a durable queue
// of content-free work, and streams windows to their jobs' workers. The UI
// only reads its status.
package sync

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	stdsync "sync"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// Limits are the contract bounds the service streams within; the runtime
// passes the generated values of packages/common/contracts/limits.ts.
type Limits struct {
	FrameBytes         int
	FrameEvents        int
	ContextCallBytes   int
	ContextResultBytes int
	ContextCallMS      int
	HistoryRunWindows  int
	ChatRegistration   int
	// SourceStatusMessages bounds one source status request (M3b).
	SourceStatusMessages int
	// SuggestContext is SUGGEST_CONTEXT_MESSAGES: the messages a target job
	// streams before its target.
	SuggestContext int
	// SetupSummaryMinIntervalMS is SETUP_SUMMARY_MIN_INTERVAL_MS: how often at
	// most the service sends the API its setup summary (setup_summary.go).
	// Zero sends none.
	SetupSummaryMinIntervalMS int
}

// Media is one attachment's bytes and media type, fetched for one stream.
type Media struct {
	Mime  string
	Bytes []byte
}

// Config is one service: one local database (one network) and one session.
type Config struct {
	Network      string
	ConnectionID string
	Generation   string
	// Origin is the API origin; AppVersion the app's version header.
	Origin     string
	AppVersion string
	// Session is the API session's Cookie header, read from the platform
	// keychain by native code. The service keeps it in memory only.
	Session string
	// Location is the timezone history days are planned in.
	Location *time.Location
	Writer   *sql.DB
	Readers  localmatrix.Queryer
	Limits   Limits
	// Context answers one context call for an account from the local database.
	Context func(ctx context.Context, accountID string, query []byte) ([]byte, error)
	// Media fetches a message's attachment, or nil when it cannot.
	Media func(ctx context.Context, chat localmatrix.ChatScope, handle string, maxBytes int) (*Media, error)
	// Profiles names the senders the device knows.
	Profiles func(ctx context.Context, senders []string) (map[string]string, error)
	Clock    Clock
	// HTTPClient makes API requests; nil uses a default client.
	HTTPClient *http.Client
	Log        Logger
	// OnStatus is a content-free hint that Status changed.
	OnStatus func()

	// The setup checklist (setup.go).
	//
	// Installation is this phone's installation id, read from the platform
	// keychain by native code like the session; empty when the app has not
	// made one yet. DeviceModel is the model the phone reports, or empty.
	Installation string
	DeviceModel  string
	// Linked says whether a chat app account is linked on this connection;
	// nil reads it from the local chats.
	Linked func(ctx context.Context) (bool, error)
	// SourceHistory reads the source's own history tables; nil for a source
	// that keeps none.
	SourceHistory func(ctx context.Context) (SourceHistory, error)
	// OnSetup is a content-free hint that these facts changed.
	OnSetup func(facts []FactID)
	// StreamReadTimeout bounds one read of a job socket; zero is
	// streamReadTimeout. Tests shorten it.
	StreamReadTimeout time.Duration
}

// Service is a running sync service.
type Service struct {
	cfg          Config
	clock        Clock
	log          Logger
	api          *apiClient
	socketClient *http.Client
	queue        queue
	chats        chats
	known        knownSources
	locks        *locks
	ctx          context.Context
	cancel       context.CancelFunc
	workers      stdsync.WaitGroup
	wakePlanner  chan struct{}
	wakeLanes    []chan struct{}
	// wakeRemember asks the remember loop to read the open requests again.
	wakeRemember chan struct{}
	mu           stdsync.Mutex
	// dirty holds chats to plan and the earliest time to plan each.
	dirty  map[string]time.Time
	status statusState
	// jobs are the jobs the app asked the service to stream.
	jobs targetJobs
	// parking orders parking a chat against the app's hints (parking.go);
	// hints counts those hints.
	parking stdsync.Mutex
	hints   uint64
	// busy counts planning passes and items in progress, under mu; activity
	// wakes drains (drain.go).
	busy     int
	activity activity
	// registering makes one registration of chats at a time (items.go), so
	// the checklist's fact and a lane's item never send the same chat twice.
	registering stdsync.Mutex
	// setup is the setup checklist's reconciler (setup_loop.go).
	setup setupRun
	// summary sends the setup summary to the API (setup_summary.go); nil when
	// the limits ask for none.
	summary *summarySender
}

// The positions of the lanes' wake channels in Service.wakeLanes.
const (
	liveWake = iota
	historyWake
	rememberWake
)

func validConfig(cfg Config) error {
	origin, err := url.Parse(cfg.Origin)
	if err != nil || (origin.Scheme != "https" && origin.Scheme != "http") || origin.Host == "" ||
		origin.Path != "" || origin.RawQuery != "" || origin.User != nil {
		return errors.New("sync API origin must be a bare http or https origin")
	}
	if cfg.Writer == nil || cfg.Readers == nil || cfg.Location == nil || cfg.AppVersion == "" ||
		cfg.Limits.FrameBytes < 1 || cfg.Limits.FrameEvents < 1 || cfg.Limits.HistoryRunWindows < 1 ||
		cfg.Limits.ChatRegistration < 1 || cfg.Limits.ContextResultBytes < 1 || cfg.Limits.ContextCallMS < 1 ||
		cfg.Limits.SourceStatusMessages < 1 || cfg.Limits.SetupSummaryMinIntervalMS < 0 {
		return errors.New("incomplete sync configuration")
	}
	return nil
}

// Start starts the service: it plans every chat with unplanned observations,
// resumes the queue and reads the open Remember this requests.
func Start(cfg Config) (*Service, error) {
	if err := validConfig(cfg); err != nil {
		return nil, err
	}
	if cfg.Clock == nil {
		cfg.Clock = SystemClock
	}
	if cfg.Log == nil {
		cfg.Log = discardLog
	}
	if cfg.OnStatus == nil {
		cfg.OnStatus = func() {}
	}
	if cfg.OnSetup == nil {
		cfg.OnSetup = func([]FactID) {}
	}
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{}
	}
	ctx, cancel := context.WithCancel(context.Background())
	service := &Service{
		cfg: cfg, clock: cfg.Clock, log: cfg.Log,
		api: &apiClient{origin: cfg.Origin, appVersion: cfg.AppVersion, session: cfg.Session, client: client},
		// The job socket carries only its ticket: this client has no cookie jar.
		socketClient: &http.Client{Transport: client.Transport},
		queue:        queue{db: cfg.Writer},
		chats:        chats{db: cfg.Writer},
		known:        knownSources{db: cfg.Writer},
		ctx:          ctx, cancel: cancel,
		wakePlanner:  make(chan struct{}, 1),
		wakeLanes:    []chan struct{}{make(chan struct{}, 1), make(chan struct{}, 1), make(chan struct{}, 1)},
		wakeRemember: make(chan struct{}, 1),
		dirty:        map[string]time.Time{},
		setup:        setupRun{trigger: setupTrigger{wake: make(chan struct{}, 1)}},
	}
	service.locks = &locks{held: map[string]*heldLock{}, api: service.api, chats: service.chats, clock: cfg.Clock,
		log: cfg.Log, changed: service.changed, base: ctx}
	service.status.state = "running"
	// The planner's first scan of every chat and the first read of the open
	// Remember this requests count as work, so a drain started with the
	// service waits for them.
	service.busy = 2
	service.workers.Add(6)
	service.startSummary()
	// The checklist's first pass runs every fact's ensure, with the backoff of
	// failing facts lifted: a start is a hard trigger.
	service.triggerSetup(triggerHard)
	go service.setupLoop()
	go service.planLoop()
	go service.laneLoop(liveLane, service.wakeLanes[liveWake])
	go service.laneLoop(historyLane, service.wakeLanes[historyWake])
	go service.laneLoop(rememberLane, service.wakeLanes[rememberWake])
	go service.rememberLoop()
	service.log("sync.started", Fields{"network": cfg.Network})
	service.changed()
	return service, nil
}

// Stop ends the service and gives back the upload locks it holds, so
// another device may take those chats at once. A release already in flight
// is waited for, not cancelled.
func (s *Service) Stop() {
	s.cancel()
	s.workers.Wait()
	for _, key := range s.locks.keys() {
		if err := s.locks.release(key); err != nil {
			s.log("sync.lock_release_failed", Fields{"chatKey": key})
		}
	}
	s.locks.wait()
	s.mu.Lock()
	s.status.state = "stopped"
	s.mu.Unlock()
	s.recordStopped()
	s.log("sync.stopped", Fields{})
	s.changed()
}

// Notify marks a chat changed: a committed local write for chatKey.
func (s *Service) Notify(chatKey string) {
	s.mu.Lock()
	if _, pending := s.dirty[chatKey]; !pending {
		s.dirty[chatKey] = time.Time{}
	}
	s.mu.Unlock()
	s.activity.notify()
	signal(s.wakePlanner)
	// A local write is a connector change event: the chats, the history and
	// the chat app's link may have moved.
	s.triggerSetup(triggerChange)
}

func signal(channel chan struct{}) {
	select {
	case channel <- struct{}{}:
	default:
	}
}

func (s *Service) wakeAllLanes() {
	for _, lane := range s.wakeLanes {
		signal(lane)
	}
}

func (s *Service) changed() {
	s.cfg.OnStatus()
}

// SourceChanged is a connector change event that names no chat: the source
// delivered something (a history sync notification, say) that may have moved
// the checklist. The pass it asks for is throttled like a local write's.
func (s *Service) SourceChanged() { s.triggerSetup(triggerChange) }

// Reconcile runs the setup checklist again with the backoff of failing facts
// lifted: the hard trigger alone, for a start asked again with nothing changed
// (a sign-in or a link the app reports that way). Resume does this and more.
func (s *Service) Reconcile() { s.triggerSetup(triggerHard) }

// Resume is the app's hint, and the service's hard trigger. The app gives it
// on the foreground, after a sign-in or a link, when the network came back,
// when a selection change on this phone settled (M2f, M3c) and when the
// change feed reported that a group's chats or entitlement changed elsewhere
// (C120, M7). It runs every fact of the setup checklist again with the
// backoff of failing facts lifted, so a phone the API does not know yet is
// registered and the lanes ask again by themselves; it asks again at once for
// the chats parked because no paid group funded them; and it asks for the
// open Remember this requests (P3-18), since the user may just have asked
// for one. The work runs on its own goroutines, and Resume does not wait for
// the network.
func (s *Service) Resume() error {
	s.triggerSetup(triggerHard)
	unparked, err := s.unpark(s.ctx)
	if err != nil {
		s.recordError("queue_write")
	}
	signal(s.wakeRemember)
	if unparked > 0 || err != nil {
		signal(s.wakePlanner)
		s.wakeAllLanes()
		s.changed()
	}
	return err
}

// sleepUntil waits for a wake signal, the due time (zero: none) or the end.
func (s *Service) sleepUntil(wake chan struct{}, due time.Time) {
	var timer <-chan time.Time
	if !due.IsZero() {
		timer = s.clock.After(max(due.Sub(s.clock.Now()), time.Millisecond))
	}
	select {
	case <-s.ctx.Done():
	case <-wake:
	case <-timer:
	}
}

// laneLoop works through one lane's due items in plan order.
func (s *Service) laneLoop(kinds lane, wake chan struct{}) {
	defer s.workers.Done()
	for s.ctx.Err() == nil {
		if s.blocked() {
			s.sleepUntil(wake, time.Time{})
			continue
		}
		next, due, err := s.queue.next(s.ctx, kinds, s.clock.Now())
		if err != nil {
			s.recordError("queue_read")
			s.sleepUntil(wake, s.clock.Now().Add(retryBase))
			continue
		}
		if next == nil {
			s.sleepUntil(wake, due)
			continue
		}
		s.working()
		s.process(next)
		s.done()
	}
}
