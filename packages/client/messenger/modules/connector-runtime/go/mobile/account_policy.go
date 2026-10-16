package mobile

import (
	"context"
	"errors"
	"sync"
	"time"

	devicesync "telephone.computer/connector-runtime/sync"
)

// Platform policy for one account's source (C130, research 2026-10-17T00-49-32
// R5 to R8). The runtime holds an account back when the source rate-limits it
// (waiting), bans it or asks for a checkpoint (restricted), or has sent
// nothing for days (needs_primary_phone). The state lives in memory: the
// source is the authority and says it again when the account next connects,
// so a restart needs no stored copy. Nothing here re-pairs an account.

// The states the app reads (native/account.ts).
const (
	accountOK                = "ok"
	accountWaiting           = "waiting"
	accountRestricted        = "restricted"
	accountNeedsPrimaryPhone = "needs_primary_phone"
)

// The reason codes the app reads (native/account.ts). A WhatsApp temporary
// ban adds its own code: temporary_ban_<code>.
const (
	reasonRateLimited    = "rate_limited"
	reasonMetaCheckpoint = "meta_checkpoint"
	reasonMetaChallenge  = "meta_challenge"
	reasonMetaSuspended  = "meta_suspended"
	reasonQuietSource    = "quiet_source"
)

const (
	rateLimitBackoffBase = nativeRateLimitBackoffBaseMs * time.Millisecond
	rateLimitBackoffMax  = nativeRateLimitBackoffMaxMs * time.Millisecond
	accountQuietAfter    = nativeAccountQuietDays * 24 * time.Hour
)

// errAccountHeld marks a send the platform policy holds back: the account is
// waiting out a rate limit or is restricted. Nothing was saved.
var errAccountHeld = errors.New("account held back by platform policy")

// accountState is one account's state with the code that explains it.
type accountState struct {
	State  string
	Reason string
	// RetryAt is when a waiting account tries again, or when a dated ban ends;
	// zero otherwise.
	RetryAt time.Time
}

type accountEntry struct {
	// restricted is the reason the account is restricted, "" when it is not.
	restricted      string
	restrictedUntil time.Time
	waitingUntil    time.Time
	// rateHits counts rate limits in a row, until a send succeeds.
	rateHits int
	lastData time.Time
}

type accountPolicy struct {
	// ctx ends the timers that announce a wait's end when the runtime closes.
	ctx   context.Context
	clock devicesync.Clock
	// jitter returns a number in [0, 1).
	jitter func() float64
	// changed is a content-free hint that some account's state changed.
	changed func()
	log     devicesync.Logger

	mu       sync.Mutex
	accounts map[string]*accountEntry
}

func newAccountPolicy(ctx context.Context, clock devicesync.Clock, jitter func() float64, changed func(), log devicesync.Logger) *accountPolicy {
	return &accountPolicy{ctx: ctx, clock: clock, jitter: jitter, changed: changed, log: log, accounts: map[string]*accountEntry{}}
}

// entry returns the account's entry; the caller holds mu.
func (policy *accountPolicy) entry(accountID string) *accountEntry {
	current := policy.accounts[accountID]
	if current == nil {
		current = &accountEntry{}
		policy.accounts[accountID] = current
	}
	return current
}

// announce logs a state change by its state and reason code, which a log line
// may carry (never the account, which is a phone number or a handle), and
// hints the app to read the state again.
func (policy *accountPolicy) announce(event, state, reason string) {
	policy.log(event, devicesync.Fields{"state": state, "code": reason})
	policy.changed()
}

// linked starts counting an account's quiet time from lastData, the newest
// the store knew; the zero time starts the count now.
func (policy *accountPolicy) linked(accountID string, lastData time.Time) {
	now := policy.clock.Now()
	if lastData.IsZero() || lastData.After(now) {
		lastData = now
	}
	policy.mu.Lock()
	defer policy.mu.Unlock()
	if current := policy.entry(accountID); lastData.After(current.lastData) {
		current.lastData = lastData
	}
}

// sourceData records that the source sent the account something.
func (policy *accountPolicy) sourceData(accountID string) {
	now := policy.clock.Now()
	policy.mu.Lock()
	current := policy.entry(accountID)
	wasQuiet := !current.lastData.IsZero() && now.Sub(current.lastData) >= accountQuietAfter
	current.lastData = now
	policy.mu.Unlock()
	if wasQuiet {
		policy.announce("account.data_resumed", accountOK, reasonQuietSource)
	}
}

// backoff is the wait after the hits-th rate limit in a row: doubling from
// the base to the maximum, then cut by up to half at random (equal jitter).
func (policy *accountPolicy) backoff(hits int) time.Duration {
	wait := rateLimitBackoffBase
	for step := 1; step < hits && wait < rateLimitBackoffMax; step++ {
		wait *= 2
	}
	wait = min(wait, rateLimitBackoffMax)
	half := wait / 2
	return half + time.Duration(policy.jitter()*float64(half))
}

// rateLimited holds the account's sends for a backoff wait, and announces
// the end of the wait so the app delivers what waited. A limit reported
// while the account already waits (a send that was in flight) changes
// nothing.
func (policy *accountPolicy) rateLimited(accountID string) {
	now := policy.clock.Now()
	policy.mu.Lock()
	current := policy.entry(accountID)
	if now.Before(current.waitingUntil) {
		policy.mu.Unlock()
		return
	}
	current.rateHits++
	wait := policy.backoff(current.rateHits)
	current.waitingUntil = now.Add(wait)
	policy.mu.Unlock()
	policy.announce("account.waiting", accountWaiting, reasonRateLimited)
	go func() {
		select {
		case <-policy.ctx.Done():
		case <-policy.clock.After(wait):
			policy.announce("account.wait_ended", accountOK, reasonRateLimited)
		}
	}()
}

// sendSucceeded ends a run of rate limits: the next one waits the base again.
func (policy *accountPolicy) sendSucceeded(accountID string) {
	policy.mu.Lock()
	defer policy.mu.Unlock()
	policy.entry(accountID).rateHits = 0
}

// restrict stops the account's sends and source traffic until the source
// lets it connect again. until is the end of a ban the source dated, or zero.
func (policy *accountPolicy) restrict(accountID, reason string, until time.Time) {
	policy.mu.Lock()
	current := policy.entry(accountID)
	same := current.restricted == reason
	current.restricted, current.restrictedUntil = reason, until
	policy.mu.Unlock()
	if !same {
		policy.announce("account.restricted", accountRestricted, reason)
	}
}

// connected ends a restriction: the source accepted the account again.
func (policy *accountPolicy) connected(accountID string) {
	policy.mu.Lock()
	current := policy.entry(accountID)
	was := current.restricted
	current.restricted, current.restrictedUntil = "", time.Time{}
	policy.mu.Unlock()
	if was != "" {
		policy.announce("account.unrestricted", accountOK, was)
	}
}

// status is the account's state now: restricted, else waiting, else needing
// the primary phone, else ok.
func (policy *accountPolicy) status(accountID string) accountState {
	now := policy.clock.Now()
	policy.mu.Lock()
	defer policy.mu.Unlock()
	current := policy.accounts[accountID]
	switch {
	case current == nil:
		return accountState{State: accountOK}
	case current.restricted != "":
		return accountState{State: accountRestricted, Reason: current.restricted, RetryAt: current.restrictedUntil}
	case now.Before(current.waitingUntil):
		return accountState{State: accountWaiting, Reason: reasonRateLimited, RetryAt: current.waitingUntil}
	case !current.lastData.IsZero() && now.Sub(current.lastData) >= accountQuietAfter:
		return accountState{State: accountNeedsPrimaryPhone, Reason: reasonQuietSource}
	}
	return accountState{State: accountOK}
}

// held reports whether sends and source traffic for the account stop now.
func (policy *accountPolicy) held(accountID string) bool {
	state := policy.status(accountID).State
	return state == accountRestricted || state == accountWaiting
}
