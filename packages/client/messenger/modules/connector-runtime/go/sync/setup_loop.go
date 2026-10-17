package sync

import (
	"context"
	stdsync "sync"
	"sync/atomic"
	"time"
)

// The reconciler: one goroutine that runs every fact's ensure on each
// trigger and writes what changed. A fact already true costs nothing: the
// derived facts read the local database, and the facts that call the API run
// only when they are not done.
//
// Triggers (target §10): the start; Resume, which the app calls on the
// foreground, a sign-in, a link, the network coming back and a change-feed
// read; the app's own reports; a local write (a connector change event, at
// most one pass a second, the last one trailing); an API answer that names a
// fact; and the end of an ensure that changed a fact. A failing fact retries
// with bounded backoff on its own; nothing runs on a period.

// setupGate holds the answers that stop the lanes from asking the API in
// vain. It is a cache of the last answers, not the authority: the API's next
// answer decides, and the checklist rows say what the app shows.
type setupGate struct {
	mu              stdsync.Mutex
	unauthenticated bool
	upgrade         bool
	device          bool

	// The device registrations a `device_registration_required` answer asks
	// for are spaced out: the answer re-runs the device fact at once, but an
	// API that keeps saying the phone is not registered right after it was
	// would make that a loop with no pause. Each answer that follows one
	// waits on the service's backoff (1 s, doubling to ten minutes), and the
	// app's hints lift the wait. reranAt is when a registration last ended
	// such an answer; notBefore is the earliest the next one runs without a
	// hint, in milliseconds.
	reranAt   time.Time
	streak    int
	notBefore int64
}

// set records the answer kind and reports whether it was news.
func (g *setupGate) set(kind string, now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	switch kind {
	case "unauthenticated":
		known := g.unauthenticated
		g.unauthenticated = true
		return !known
	case "upgrade_required":
		known := g.upgrade
		g.upgrade = true
		return !known
	case "device_registration_required":
		known := g.device
		g.device = true
		if !known {
			g.paceRequired(now)
		}
		return !known
	}
	return false
}

// paceRequired sets when the registration a new answer asks for may run: at
// once for the first, after the backoff for one that follows a registration
// the last answer asked for. The caller holds the lock.
func (g *setupGate) paceRequired(now time.Time) {
	if g.reranAt.IsZero() || now.Sub(g.reranAt) >= retryMax {
		g.streak, g.notBefore = 0, 0
		return
	}
	g.notBefore = millis(now) + backoff(g.streak).Milliseconds()
	g.streak++
}

// clearDevice reports whether the device gate was set: a registration that
// clears it ended the answer that asked for it.
func (g *setupGate) clearDevice(now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	was := g.device
	g.device = false
	if was {
		g.reranAt = now
	}
	return was
}

// deviceWait is the snapshot the device fact acts on: the answers that stop
// the service, whether the API said the phone is not registered, and until
// when (milliseconds) its registration waits on the backoff.
func (g *setupGate) deviceWait() (unauthenticated, upgrade, required bool, until int64) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.unauthenticated, g.upgrade, g.device, g.notBefore
}

func (g *setupGate) snapshot() (unauthenticated, upgrade, device bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.unauthenticated, g.upgrade, g.device
}

// state is the sync state the gate gives the status: signed_out,
// upgrade_required or device_unregistered; empty when the lanes may work.
func (g *setupGate) state() string {
	unauthenticated, upgrade, device := g.snapshot()
	switch {
	case unauthenticated:
		return "signed_out"
	case upgrade:
		return "upgrade_required"
	case device:
		return "device_unregistered"
	}
	return ""
}

// The kinds of trigger. A hard one (the start, a hint from the app) also
// lifts the backoff of failing facts once. A plain one (an answer that names
// a fact) runs at once. A change event (a local write) is throttled.
type triggerKind int

const (
	triggerChange triggerKind = iota
	triggerPlain
	triggerHard
)

// setupTrigger wakes the reconciler.
type setupTrigger struct {
	mu                  stdsync.Mutex
	hard, plain, change bool
	wake                chan struct{}
}

func (t *setupTrigger) fire(kind triggerKind) {
	t.mu.Lock()
	switch kind {
	case triggerHard:
		t.hard = true
	case triggerPlain:
		t.plain = true
	default:
		t.change = true
	}
	t.mu.Unlock()
	signal(t.wake)
}

func (t *setupTrigger) take() (hard, plain, change bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	hard, plain, change = t.hard, t.plain, t.change
	t.hard, t.plain, t.change = false, false, false
	return hard, plain, change
}

// keep puts a change trigger back for the trailing pass, without waking.
func (t *setupTrigger) keep() {
	t.mu.Lock()
	t.change = true
	t.mu.Unlock()
}

// setupRun is the service's checklist state.
type setupRun struct {
	gate    setupGate
	trigger setupTrigger
	// deviceVerified: the device ensure ran for this service, so for this
	// session. A row left done by an earlier session proves nothing about
	// this one, which the API has not bound to a device yet. It is a cache:
	// a service that lost it asks once more, and the request is idempotent.
	deviceVerified atomic.Bool
}

func (s *Service) triggerSetup(kind triggerKind) { s.setup.trigger.fire(kind) }

// answerSeen records an API answer that stops the lanes, wakes the
// reconciler to say so in the checklist, and wakes drains.
func (s *Service) answerSeen(kind string) {
	if !s.setup.gate.set(kind, s.clock.Now()) {
		return
	}
	s.log("sync.blocked", Fields{"kind": kind})
	s.triggerSetup(triggerPlain)
	s.activity.notify()
	s.changed()
}

// blockedState is the state the service reports while an answer stops its
// lanes, or empty.
func (s *Service) blockedState() string { return s.setup.gate.state() }

func (s *Service) blocked() bool { return s.blockedState() != "" }

// unblock wakes everything that waited on the device gate.
func (s *Service) unblock() {
	if !s.setup.gate.clearDevice(s.clock.Now()) {
		return
	}
	s.log("sync.unblocked", Fields{"kind": "device_registered"})
	signal(s.wakePlanner)
	signal(s.wakeRemember)
	s.wakeAllLanes()
	s.summary.wakeUp()
	s.activity.notify()
	s.changed()
}

// setupLoop runs the reconciler until the service stops. It sleeps until a
// trigger, the time a failing fact may run again, or the end of the gap a
// kept local-write trigger waits for.
func (s *Service) setupLoop() {
	defer s.workers.Done()
	var backoffDue, lastPass time.Time
	failures := 0
	for s.ctx.Err() == nil {
		hard, plain, change := s.setup.trigger.take()
		var gapDue time.Time
		if gap := lastPass.Add(setupNotifyGap); change && s.clock.Now().Before(gap) {
			// Local writes arrive by the thousand: keep the passes a second apart.
			s.setup.trigger.keep()
			gapDue, change = gap, false
		}
		if hard || plain || change || (!backoffDue.IsZero() && !s.clock.Now().Before(backoffDue)) {
			due, err := s.reconcileChain(hard)
			backoffDue = due
			if err != nil && s.ctx.Err() == nil {
				s.log("sync.setup_failed", Fields{"code": "reconcile", "attempts": failures + 1})
				s.recordError(codeLocalDatabase)
				backoffDue = s.clock.Now().Add(backoff(failures))
				failures++
			} else if err == nil {
				failures = 0
			}
			lastPass = s.clock.Now()
		}
		next := backoffDue
		if next.IsZero() || (!gapDue.IsZero() && gapDue.Before(next)) {
			next = gapDue
		}
		s.sleepUntil(s.setup.trigger.wake, next)
	}
}

// setupPass is one pass over the facts.
type setupPass struct {
	now  time.Time
	rows map[FactID]factRow
	hard bool
	// changed lists the facts whose state, code or counts changed; moved says
	// a state or a code did, which is what another pass may act on.
	changed []FactID
	moved   bool
	// due is the earliest a failing fact may run again; zero for none.
	due time.Time
}

func (p *setupPass) later(at int64) {
	when := time.UnixMilli(at)
	if p.due.IsZero() || when.Before(p.due) {
		p.due = when
	}
}

// record writes a fact's result when it changed, or when it counts an attempt.
func (s *Service) record(ctx context.Context, p *setupPass, id FactID, want factResult) error {
	prev, found := p.rows[id]
	row, changed := settleRow(prev, found, id, want, s.clock.Now())
	if !changed && !want.Failed {
		return nil
	}
	if err := putFactRow(ctx, s.cfg.Writer, row); err != nil {
		return err
	}
	p.rows[id] = row
	if row.State == StateFailing {
		p.later(row.NextAttemptAt)
	}
	if changed {
		p.changed = append(p.changed, id)
		p.moved = p.moved || !found || prev.State != row.State || prev.Code != row.Code
	}
	return nil
}

// reconcileChain runs passes while the facts keep moving, so the end of an
// ensure that changed a fact triggers the next, and returns when a failing
// fact is next due.
func (s *Service) reconcileChain(hard bool) (time.Time, error) {
	var due time.Time
	for pass := 0; pass < setupPassesMax && s.ctx.Err() == nil; pass++ {
		p, err := s.reconcile(s.ctx, hard)
		if err != nil {
			return time.Time{}, err
		}
		hard, due = false, p.due
		if !p.moved {
			break
		}
	}
	return due, nil
}

// reconcile runs every fact's ensure once, in checklist order, and tells the
// app which facts changed.
func (s *Service) reconcile(ctx context.Context, hard bool) (*setupPass, error) {
	rows, err := readFactRows(ctx, s.cfg.Writer)
	if err != nil {
		return nil, err
	}
	p := &setupPass{now: s.clock.Now(), rows: rows, hard: hard}
	var failure error
	for _, id := range factOrder {
		// One fact that cannot be read does not stop the others; the pass
		// reports the first failure and is tried again after a backoff.
		if err := s.runFact(ctx, p, id); err != nil {
			if ctx.Err() != nil {
				return p, err
			}
			s.log("sync.setup_failed", Fields{"code": codeLocalDatabase, "state": string(id)})
			if failure == nil {
				failure = err
			}
		}
	}
	if len(p.changed) > 0 {
		s.log("sync.setup_changed", Fields{"count": len(p.changed)})
		s.cfg.OnSetup(p.changed)
		s.changed()
	}
	return p, failure
}

func (s *Service) runFact(ctx context.Context, p *setupPass, id FactID) error {
	switch id {
	case FactSignedIn:
		return s.factSignedIn(ctx, p)
	case FactDeviceRegistered:
		return s.factDevice(ctx, p)
	case FactChatAppLinked:
		return s.factLinked(ctx, p)
	case FactHistoryReceived:
		return s.factHistory(ctx, p)
	case FactChatsRegistered:
		return s.factChats(ctx, p)
	case FactSyncRunning:
		return s.factSync(ctx, p)
	}
	return nil
}

// recordStopped writes that the lanes stopped. It runs once the workers have
// ended, so it needs no pass of its own.
func (s *Service) recordStopped() {
	ctx, cancel := context.WithTimeout(context.Background(), releaseTimeout)
	defer cancel()
	rows, err := readFactRows(ctx, s.cfg.Writer)
	if err == nil {
		prev, found := rows[FactSyncRunning]
		row, changed := settleRow(prev, found, FactSyncRunning, factResult{State: StateWorking, Code: codeStopped}, s.clock.Now())
		if changed {
			err = putFactRow(ctx, s.cfg.Writer, row)
		}
	}
	if err != nil {
		s.log("sync.setup_failed", Fields{"code": "stopped"})
	}
}

// ReportFact stores the app's report of a fact it owns, and runs the
// checklist again: a report is also the trigger for what waits on it. A
// change of the Space (space active) ends the parking of the chats no paid
// group funded at once, as the app's hint does (parking.go): the Space may
// now fund them, and the API still decides.
func (s *Service) ReportFact(ctx context.Context, report Report) error {
	changed, err := ReportFact(ctx, s.cfg.Writer, s.clock.Now(), report)
	if err != nil {
		return err
	}
	if changed {
		s.cfg.OnSetup([]FactID{report.Fact})
	}
	s.triggerSetup(triggerHard)
	if changed && report.Fact == FactSpaceActive {
		unparked, err := s.unpark(ctx)
		if err != nil {
			s.recordError("queue_write")
			return err
		}
		if unparked > 0 {
			signal(s.wakePlanner)
			s.wakeAllLanes()
			s.changed()
		}
	}
	return nil
}
