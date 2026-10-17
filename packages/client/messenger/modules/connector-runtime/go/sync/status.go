package sync

import (
	"context"
	"time"
)

// The status the UI reads (target §10): content-free counts and states.

type statusState struct {
	state      string
	lastSynced time.Time
	lastError  string
	// waitingFor holds chats whose lock another device holds.
	waitingFor map[string]bool
}

// Status is the service's state for the UI.
type Status struct {
	// State is running, stopped, or the state an answer put the lanes in
	// (signed_out, device_unregistered or upgrade_required): the lanes wait, and
	// the setup checklist (setup.go) runs the fact the answer names.
	State string
	// Queued items still to sync, of which HistoryRuns are history imports.
	Queued      int64
	HistoryRuns int64
	// Failed items gave up after their bounded attempts.
	Failed int64
	// Synced items finished.
	Synced int64
	// LocksHeld chats this device streams now; WaitingForLock chats another device streams.
	LocksHeld      int
	WaitingForLock int
	// Working items ready to sync now, the one in progress included; the rest wait out a
	// backoff, another device's lock or a parking.
	Working int64
	// NotEntitled chats no paid group funds right now.
	NotEntitled int64
	// QuotaExhausted chats whose Space has no messages left this period (C134), waiting for the
	// change feed, a renewal or an upgrade, or the period's end.
	QuotaExhausted int64
	// HistoryPaused chats whose history waits on a pause (BP-04), live windows going on.
	HistoryPaused int64
	// LastSyncedAt is when an item last finished, zero when none did.
	LastSyncedAt time.Time
	// LastError is the code of the last failure, empty when none.
	LastError string
}

func (s *Service) recordDone(current *item, at time.Time) {
	s.mu.Lock()
	s.status.lastSynced = at
	s.mu.Unlock()
	s.log("sync.item_done", Fields{"kind": string(current.Kind), "chatKey": current.ChatKey})
}

func (s *Service) recordError(code string) {
	s.mu.Lock()
	s.status.lastError = code
	s.mu.Unlock()
}

func (s *Service) waiting(chatKey string, waiting bool) {
	s.mu.Lock()
	if s.status.waitingFor == nil {
		s.status.waitingFor = map[string]bool{}
	}
	before := s.status.waitingFor[chatKey]
	if waiting {
		s.status.waitingFor[chatKey] = true
	} else {
		delete(s.status.waitingFor, chatKey)
	}
	s.mu.Unlock()
	if before != waiting {
		s.log("sync.lock_wait", Fields{"chatKey": chatKey, "state": map[bool]string{true: "waiting", false: "held"}[waiting]})
		s.changed()
	}
}

// Status reads the queue's counts and the service's state.
func (s *Service) Status(ctx context.Context) (Status, error) {
	now := s.clock.Now()
	counts, err := s.queue.counts(ctx, now)
	if err != nil {
		return Status{}, err
	}
	parked, err := s.chats.parked(ctx, now)
	if err != nil {
		return Status{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.status.state
	if blocked := s.blockedState(); state == "running" && blocked != "" {
		state = blocked
	}
	return Status{
		State: state, Queued: counts.Queued, HistoryRuns: counts.History, Failed: counts.Failed,
		Synced: counts.Done, LocksHeld: s.locks.count(), WaitingForLock: len(s.status.waitingFor),
		Working: counts.Due, NotEntitled: parked.NotEntitled, QuotaExhausted: parked.QuotaExhausted,
		HistoryPaused: parked.HistoryPaused, LastSyncedAt: s.status.lastSynced, LastError: s.status.lastError,
	}, nil
}
