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
		cfg.Limits.SourceStatusMessages < 1 {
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
	}
	service.locks = &locks{held: map[string]*heldLock{}, api: service.api, chats: service.chats, clock: cfg.Clock,
		log: cfg.Log, changed: service.changed, base: ctx}
	service.status.state = "running"
	// The planner's first scan of every chat and the first read of the open
	// Remember this requests count as work, so a drain started with the
	// service waits for them.
	service.busy = 2
	service.workers.Add(5)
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

// halt stops taking work until the service is started again, as when the
// session ended, or until Resume when the device is not registered.
func (s *Service) halt(kind string) {
	s.mu.Lock()
	state := map[string]string{
		"unauthenticated": "signed_out", "device_registration_required": "device_unregistered",
		"upgrade_required": "upgrade_required",
	}[kind]
	changed := s.status.state != state
	s.status.state = state
	s.mu.Unlock()
	if changed {
		s.log("sync.halted", Fields{"kind": kind})
		s.activity.notify()
		s.changed()
	}
}

// Resume is the app's hint that chats may be newly funded: a selection
// change on this phone settled (M2f, M3c), so the phone is registered, or
// the change feed reported a group's chats or entitlement changed elsewhere
// (C120, M7). A service halted on an unregistered device takes work again,
// and the chats parked because no paid group funded them are asked about
// again at once. The other halts end only with a new start (a new session
// or a newer app). The hint also asks for the open Remember this requests
// (P3-18), since the user may just have asked for one: the read runs on its
// own goroutine, and Resume does not wait for the network.
func (s *Service) Resume() error {
	s.mu.Lock()
	resumed := s.status.state == "device_unregistered"
	if resumed {
		s.status.state = "running"
	}
	s.mu.Unlock()
	if resumed {
		s.log("sync.resumed", Fields{"kind": "device_registered"})
	}
	unparked, err := s.unpark(s.ctx)
	if err != nil {
		s.recordError("queue_write")
	}
	signal(s.wakeRemember)
	if resumed || unparked > 0 || err != nil {
		signal(s.wakePlanner)
		s.wakeAllLanes()
		s.changed()
	}
	return err
}

func (s *Service) halted() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status.state != "running"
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
		if s.halted() {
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
