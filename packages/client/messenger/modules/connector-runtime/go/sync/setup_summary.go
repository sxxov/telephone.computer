package sync

import (
	"errors"
	"regexp"
	stdsync "sync"
	"time"
)

// The setup summary (FT-08, C131, target §10): the sync service sends the API
// a content-free copy of this connection's checklist, so an operator can see
// which devices are stuck or failing and on which fact. It is
// `PUT /v2/devices/self/setup`, one request per connection, whole: the facts,
// their states, reason codes, counts and times, and nothing the contract does
// not name (a count under another name, a code that is not a code and the
// like are left out here, not sent for the API to refuse).
//
// A summary goes out when a fact changes (the service's OnSetup hint, which
// the reconciler gives for a state, a code or a count that moved) and when a
// fact crosses its budget, which changes `stuck` with no event of its own.
// Sends are at most one per interval (Limits.SetupSummaryMinIntervalMS, the
// API's own bound), so a burst of changes is one request carrying the newest
// facts. Nothing runs on a period, and nothing is sent before the phone is a
// registered device: the API would answer device_registration_required.

// summaryFactsMax and summaryCountsMax are SETUP_FACTS_MAX and
// SETUP_FACT_COUNTS_MAX; summaryCountValueMax is the largest count a JSON
// number carries exactly.
const (
	summaryFactsMax      = 16
	summaryCountsMax     = 8
	summaryCountValueMax = 1<<53 - 1
)

var (
	// summaryCodePattern and summaryCountPattern are the contract's reason
	// code and count name; summaryNetworkPattern fits the network enum.
	summaryCodePattern    = regexp.MustCompile(`^[a-z_]{1,64}$`)
	summaryCountPattern   = regexp.MustCompile(`^[a-z_]{1,32}$`)
	summaryNetworkPattern = regexp.MustCompile(`^[a-z_]{1,32}$`)
)

// summaryCount, summaryFact and summaryBody are the request body
// (contracts http/device-setup.ts).
type summaryCount struct {
	Name  string `json:"name"`
	Value int64  `json:"value"`
}

type summaryFact struct {
	Fact     string         `json:"fact"`
	State    string         `json:"state"`
	Code     *string        `json:"code"`
	Since    string         `json:"since"`
	BudgetMs int64          `json:"budgetMs"`
	Stuck    bool           `json:"stuck"`
	Counts   []summaryCount `json:"counts"`
}

type summaryBody struct {
	Network string        `json:"network"`
	Facts   []summaryFact `json:"facts"`
}

// buildSummary is the request for a connection's facts, or false when they
// cannot make one the contract allows.
func buildSummary(network string, facts []Fact) (summaryBody, bool) {
	if !summaryNetworkPattern.MatchString(network) || len(facts) == 0 || len(facts) > summaryFactsMax {
		return summaryBody{}, false
	}
	body := summaryBody{Network: network, Facts: make([]summaryFact, 0, len(facts))}
	for _, fact := range facts {
		out := summaryFact{Fact: string(fact.ID), State: string(fact.State), Since: fact.Since.UTC().Format(time.RFC3339Nano),
			BudgetMs: fact.Budget.Milliseconds(), Stuck: fact.Stuck, Counts: []summaryCount{}}
		if fact.State != StateDone && summaryCodePattern.MatchString(fact.Code) {
			code := fact.Code
			out.Code = &code
		}
		for _, count := range fact.Counts {
			if len(out.Counts) < summaryCountsMax && summaryCountPattern.MatchString(count.Name) &&
				count.Value >= 0 && count.Value <= summaryCountValueMax {
				out.Counts = append(out.Counts, summaryCount{Name: count.Name, Value: count.Value})
			}
		}
		body.Facts = append(body.Facts, out)
	}
	return body, true
}

// summarySender is the service's sender of the setup summary.
type summarySender struct {
	s        *Service
	interval time.Duration
	wake     chan struct{}

	mu stdsync.Mutex
	// dirty: a fact changed since the last send began, or none was sent yet.
	dirty bool
	// last is when the API last answered `stored`: the API's own clock of its
	// bound started before that, so waiting the interval from here is never
	// too soon.
	last time.Time
	// tooSoonUntil is the wait the API named; failedUntil the backoff after a
	// send that failed. A change ends the second, never the first.
	tooSoonUntil, failedUntil time.Time
	failures, tooSoons        int
	// sentStuck is each fact's stuck flag in the last summary the API stored.
	sentStuck map[FactID]bool
	// parked: the last send was refused in a way another try would not
	// change (too soon twice, or an invalid request); the next change ends it.
	parked bool
}

// startSummary starts the sender when the limits ask for one, and hooks
// OnSetup so every change the reconciler or the app's reports make is its
// trigger. It runs before the service's own goroutines start.
func (s *Service) startSummary() {
	if s.cfg.Limits.SetupSummaryMinIntervalMS < 1 {
		return
	}
	m := &summarySender{s: s, interval: time.Duration(s.cfg.Limits.SetupSummaryMinIntervalMS) * time.Millisecond,
		wake: make(chan struct{}, 1), dirty: true}
	s.summary = m
	app := s.cfg.OnSetup
	s.cfg.OnSetup = func(facts []FactID) {
		app(facts)
		m.changed()
	}
	s.workers.Add(1)
	go m.loop()
}

// changed is a fact changing: the summary is due, whatever failed before.
func (m *summarySender) changed() {
	m.mu.Lock()
	m.dirty, m.parked, m.failedUntil = true, false, time.Time{}
	m.mu.Unlock()
	signal(m.wake)
}

// wakeUp asks the sender to look again, as when the device gate lifts. It is
// safe on a service with no sender.
func (m *summarySender) wakeUp() {
	if m != nil {
		signal(m.wake)
	}
}

// ready: the phone is a registered device for this session and no answer
// stops the service.
func (m *summarySender) ready() bool {
	return m.s.setup.deviceVerified.Load() && !m.s.blocked()
}

// loop sends when a summary is due and may go, and otherwise sleeps until a
// change, the end of the wait it owes, or the next fact to cross its budget.
func (m *summarySender) loop() {
	defer m.s.workers.Done()
	for m.s.ctx.Err() == nil {
		stuck, nextStuck, err := m.stuckNow()
		now := m.s.clock.Now()
		if err != nil && m.s.ctx.Err() == nil {
			// The read failed: look again soon, on the service's first backoff.
			m.s.log("sync.summary_failed", Fields{"code": codeLocalDatabase})
			nextStuck = now.Add(retryBase)
		}
		m.mu.Lock()
		for id, past := range stuck {
			if past != m.sentStuck[id] {
				// A fact crossed its budget: that is a change, with no event.
				m.dirty, m.parked = true, false
			}
		}
		dirty := m.dirty && !m.parked
		at := laterOf(m.tooSoonUntil, m.failedUntil)
		if !m.last.IsZero() {
			at = laterOf(at, m.last.Add(m.interval))
		}
		m.mu.Unlock()
		switch {
		case dirty && m.ready() && !now.Before(at):
			m.send()
		case dirty && m.ready():
			m.s.sleepUntil(m.wake, at)
		default:
			m.s.sleepUntil(m.wake, nextStuck)
		}
	}
}

func laterOf(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}

// stuckNow says which facts are past their budget at this moment, and when
// the first fact still within its budget crosses it (zero for none), from
// the checklist's rows: the same rule the app's read applies.
func (m *summarySender) stuckNow() (map[FactID]bool, time.Time, error) {
	rows, err := readFactRows(m.s.ctx, m.s.cfg.Readers)
	if err != nil {
		return nil, time.Time{}, err
	}
	now := m.s.clock.Now()
	stuck := make(map[FactID]bool, len(rows))
	var next time.Time
	for _, row := range rows {
		budget := budgetFor(row.ID, row.State, row.Code)
		progressed := time.UnixMilli(row.ProgressedAt)
		switch {
		case budget <= 0:
		case now.Sub(progressed) > budget:
			stuck[row.ID] = true
		default:
			// Stuck is strictly past the budget: a millisecond later it is true.
			if at := progressed.Add(budget + time.Millisecond); next.IsZero() || at.Before(next) {
				next = at
			}
		}
	}
	return stuck, next, nil
}

// send reads the checklist as the app does and sends it once. Changes that
// land while the request is out make the summary due again.
func (m *summarySender) send() {
	s := m.s
	now := s.clock.Now()
	facts, err := ReadSetup(s.ctx, s.cfg.Readers, now, true, now)
	if err != nil {
		if s.ctx.Err() == nil {
			m.failed(codeLocalDatabase)
		}
		return
	}
	body, ok := buildSummary(s.cfg.Network, facts)
	if !ok {
		m.refused("invalid_summary")
		return
	}
	m.mu.Lock()
	m.dirty = false
	m.mu.Unlock()
	reply, err := s.api.putSetupSummary(s.ctx, body)
	if s.ctx.Err() != nil {
		return
	}
	switch {
	case err != nil:
		code := codeRequestFailed
		if errors.Is(err, errUnsupported) {
			code = codeUnsupportedAnswer
		}
		m.failed(code)
	case reply.Kind == "stored":
		m.stored(facts)
	case reply.Kind == "too_soon":
		m.tooSoon(reply)
	case reply.Kind == "invalid_request":
		m.refused("invalid_request")
	case blocking(reply.Kind) != nil:
		m.mu.Lock()
		m.dirty = true
		m.mu.Unlock()
		s.answerSeen(reply.Kind)
	default:
		m.failed(codeUnsupportedAnswer)
	}
}

// stored: the API keeps the summary.
func (m *summarySender) stored(facts []Fact) {
	sent := make(map[FactID]bool, len(facts))
	for _, fact := range facts {
		sent[fact.ID] = fact.Stuck
	}
	m.mu.Lock()
	m.last, m.failures, m.tooSoons, m.sentStuck = m.s.clock.Now(), 0, 0, sent
	m.failedUntil, m.tooSoonUntil = time.Time{}, time.Time{}
	m.mu.Unlock()
	m.s.log("sync.summary_sent", Fields{"kind": "stored", "count": len(facts)})
}

// tooSoon: this network's summary was written less than the interval ago (the
// API holds each network of a phone to its own interval, so only an earlier run
// of this connection can have written it). The newest summary goes once more
// after the wait the API named; refused again, it waits for the next change.
func (m *summarySender) tooSoon(reply answer) {
	wait := reply.RetryAfter
	var ms int64
	if reply.field("retryAfterMs", &ms) == nil && ms > 0 {
		wait = time.Duration(ms) * time.Millisecond
	}
	if wait <= 0 {
		wait = m.interval
	}
	now := m.s.clock.Now()
	m.mu.Lock()
	m.dirty = true
	m.tooSoons++
	if m.tooSoons > 1 {
		m.parked, m.tooSoons = true, 0
	} else {
		m.tooSoonUntil = now.Add(wait)
	}
	m.mu.Unlock()
	m.s.log("sync.summary_deferred", Fields{"kind": "too_soon", "durationMs": wait.Milliseconds()})
}

// failed: the request did not get an answer this version reads. It goes again
// with the service's bounded backoff, sooner when a change makes it due.
func (m *summarySender) failed(code string) {
	now := m.s.clock.Now()
	m.mu.Lock()
	m.dirty = true
	m.failedUntil = now.Add(backoff(m.failures))
	m.failures++
	attempts := m.failures
	m.mu.Unlock()
	m.s.log("sync.summary_failed", Fields{"code": code, "attempts": attempts})
}

// refused: nothing about trying again would differ, so the summary waits for
// the next change.
func (m *summarySender) refused(code string) {
	m.mu.Lock()
	m.dirty, m.parked = true, true
	m.mu.Unlock()
	m.s.log("sync.summary_failed", Fields{"code": code})
}
