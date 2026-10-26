package sync

import (
	"context"
	"encoding/json"
	"errors"
	"time"
)

// Working one queue item: hold the chat's upload lock, post the item to the
// API (idempotent, so a replay after a kill finds the same job), stream the
// job, then mark the item done in the queue.

type outcomeKind int

const (
	outcomeDone outcomeKind = iota
	// outcomeRetry counts a failed attempt and retries after a backoff.
	outcomeRetry
	// outcomeLockLost asks for the lock again before the next attempt.
	outcomeLockLost
	// outcomeNotEntitled: no paid group funds the chat now.
	outcomeNotEntitled
	// outcomeQuotaExhausted: the funding Space has no messages left this
	// period (C134); the chat waits for the change feed, a renewal or an
	// upgrade, or the period's end.
	outcomeQuotaExhausted
	// outcomeHistoryPaused: the chat's history is paused (BP-04), by the Space at
	// the gift plus its share of the period's messages or by this member; the
	// chat's history items wait for the change feed, a continue or a resume, or
	// the period's end, and its live windows go on.
	outcomeHistoryPaused
	// outcomeSpendHeld: OpenAI's spend limit holds new paid work (C141, llm_budget_reached). The
	// chat's items wait out the API's hold, spending no attempt, and then ask again.
	outcomeSpendHeld
	// outcomeFailed gives the item up: the API refused it for good.
	outcomeFailed
)

type outcome struct {
	kind  outcomeKind
	after time.Duration
	code  string
	// hints is the service's hint count before the API was asked, which a
	// not_entitled answer is parked against.
	hints uint64
}

func done() outcome { return outcome{kind: outcomeDone} }

// spendHold is how long a chat's items wait after llm_budget_reached: the API's Retry-After, within
// spendHoldMin and spendHoldMax; an answer that names none waits the ceiling.
func spendHold(retryAfter time.Duration) time.Duration {
	if retryAfter <= 0 {
		return spendHoldMax
	}
	return min(max(retryAfter, spendHoldMin), spendHoldMax)
}
func retry(code string, after time.Duration) outcome {
	return outcome{kind: outcomeRetry, code: code, after: after}
}

// process works one item; every path ends in a queue write.
func (s *Service) process(current *item) {
	ctx := s.ctx
	state, found, err := s.chats.read(ctx, current.ChatKey)
	if err == nil && !found {
		err = errors.New("queued item without its chat")
	}
	if err == nil && !state.Registered {
		_, err = s.register(ctx)
		if err == nil {
			state, _, err = s.chats.read(ctx, current.ChatKey)
		}
	}
	if err != nil {
		s.settle(current, s.failure(err, "chat_state"))
		return
	}
	hints := s.hintCount()
	lock, err := s.locks.ensure(ctx, state)
	if err != nil {
		s.settle(current, s.failure(err, "upload_lock"))
		return
	}
	switch lock.Outcome {
	case lockBusy:
		s.waiting(current.ChatKey, true)
		s.postpone(current, lock.Due)
		return
	case lockNotEntitled:
		s.settle(current, outcome{kind: outcomeNotEntitled, hints: hints})
		return
	case lockUnknownChat:
		_ = s.chats.setRegistered(ctx, []string{state.Key}, false)
		s.settle(current, retry("unknown_chat", 0))
		return
	}
	s.waiting(current.ChatKey, false)
	work, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(lock.Ctx, cancel)
	result := s.run(work, current, state)
	stop()
	cancel()
	if lock.Ctx.Err() != nil && ctx.Err() == nil && result.kind != outcomeDone {
		result = outcome{kind: outcomeLockLost}
	}
	result.hints = hints
	s.settle(current, result)
}

func (s *Service) run(ctx context.Context, current *item, state chatState) outcome {
	switch current.Kind {
	case kindWindow:
		return s.runWindow(ctx, current, state)
	case kindHistory:
		return s.runHistory(ctx, current, state)
	case kindEdit:
		return s.runEdit(ctx, current, state)
	case kindDelete:
		return s.runDelete(ctx, current, state)
	case kindRemember:
		return s.runRemember(ctx, current, state)
	}
	return outcome{kind: outcomeFailed, code: "unknown_kind"}
}

// failure maps an error to an outcome: an answer the checklist acts on is
// recorded there and the item waits, without counting an attempt; anything
// else is retried.
func (s *Service) failure(err error, code string) outcome {
	var stop errBlocked
	if errors.As(err, &stop) {
		s.answerSeen(stop.kind)
		return outcome{kind: outcomeLockLost}
	}
	if errors.Is(err, errUnsupported) {
		code = "unsupported_answer"
	}
	return retry(code, 0)
}

func (s *Service) postpone(current *item, due time.Time) {
	if err := s.queue.postpone(s.ctx, current.ID, due); err != nil {
		s.recordError("queue_write")
	}
}

// settle records an item's outcome and gives the chat's lock back once the
// chat has nothing more queued.
func (s *Service) settle(current *item, result outcome) {
	ctx := s.ctx
	if ctx.Err() != nil {
		return
	}
	var err error
	now := s.clock.Now()
	switch result.kind {
	case outcomeDone:
		err = s.queue.finish(ctx, current.ID, "done")
		s.recordDone(current, now)
	case outcomeFailed:
		err = s.queue.finish(ctx, current.ID, "failed")
		s.log("sync.item_failed", Fields{"kind": string(current.Kind), "code": result.code})
		s.recordError(result.code)
	case outcomeNotEntitled:
		err = s.park(ctx, current.ChatKey, now, result.hints, notEntitledRecheck, "sync.not_entitled", "")
	case outcomeQuotaExhausted:
		err = s.park(ctx, current.ChatKey, now, result.hints, quotaRecheck(result.after), "sync.quota_exhausted", parkQuota)
	case outcomeHistoryPaused:
		err = s.parkHistory(ctx, current.ChatKey, now, result.hints, quotaRecheck(result.after))
	case outcomeSpendHeld:
		// The refusal is the API's, not this item's: every queued item of the chat waits the hold out.
		wait := spendHold(result.after)
		err = s.queue.postponeChat(ctx, current.ChatKey, now.Add(wait))
		s.log("sync.spend_held", Fields{"chatKey": current.ChatKey, "kind": string(current.Kind), "durationMs": wait.Milliseconds()})
	case outcomeLockLost:
		err = s.queue.postpone(ctx, current.ID, now.Add(retryBase))
	default:
		var failed bool
		failed, err = s.queue.retry(ctx, current, now, result.after)
		s.log("sync.item_retry", Fields{"kind": string(current.Kind), "code": result.code, "attempts": current.Attempts + 1})
		if failed {
			s.recordError(result.code)
		}
	}
	if err != nil {
		s.recordError("queue_write")
	}
	if result.kind != outcomeRetry && result.kind != outcomeLockLost {
		s.releaseIdle(current)
	}
	s.changed()
}

// releaseIdle gives the lock back when the chat has no queued item left (but history parked on a pause, BP-04).
func (s *Service) releaseIdle(current *item) {
	pending, err := s.queue.pendingFor(s.ctx, current.ChatKey, current.ID, s.clock.Now())
	if err != nil || pending {
		return
	}
	if err := s.locks.release(current.ChatKey); err != nil {
		s.log("sync.lock_release_failed", Fields{"chatKey": current.ChatKey})
	}
}

// register sends up to one page of the chats the API does not know (P1-18)
// and returns how many it confirmed. Two callers want it at once, the
// checklist's chats fact and a lane that found its chat unregistered: one
// registers at a time, and the other then finds nothing left to send, so a
// chat is sent once.
func (s *Service) register(ctx context.Context) (int, error) {
	s.registering.Lock()
	defer s.registering.Unlock()
	pending, err := s.chats.unregistered(ctx, s.cfg.Limits.ChatRegistration)
	if err != nil || len(pending) == 0 {
		return 0, err
	}
	refs := make([]chatRef, len(pending))
	for index, chat := range pending {
		refs[index] = chatRef{Network: chat.Scope.Network, AccountID: chat.Scope.AccountID, ConversationID: chat.Scope.PortalID}
	}
	result, keys, err := s.api.registerChats(ctx, refs)
	if err != nil {
		return 0, err
	}
	if result.Kind != "registered" {
		if stop := blocking(result.Kind); stop != nil {
			return 0, stop
		}
		return 0, errors.Join(errUnsupported, errors.New("chat registration answer "+result.Kind))
	}
	confirmed := make([]string, 0, len(keys))
	for index, key := range keys {
		// The API derives the same chat key (target §3); a different one is not this chat.
		if key == pending[index].Key {
			confirmed = append(confirmed, key)
		}
	}
	s.log("sync.chats_registered", Fields{"count": len(confirmed)})
	if len(confirmed) == 0 {
		return 0, errNoChatConfirmed
	}
	return len(confirmed), s.chats.setRegistered(ctx, confirmed, true)
}

// enqueueAnswer maps an enqueue answer that names no job to an outcome.
func (s *Service) enqueueAnswer(result answer) outcome {
	switch result.Kind {
	case "upload_lock_required":
		return outcome{kind: outcomeLockLost}
	case "not_entitled":
		return outcome{kind: outcomeNotEntitled}
	case "quota_exhausted":
		// Retry-After is the end of the Space's period; a feed entry ends it sooner (parking.go).
		return outcome{kind: outcomeQuotaExhausted, after: result.RetryAfter, code: result.Kind}
	case "history_paused":
		// The same wait, for the history alone.
		return outcome{kind: outcomeHistoryPaused, after: result.RetryAfter, code: result.Kind}
	case "llm_budget_reached":
		// Retry-After is the end of the API's hold on new paid work (OpenAI's spend limit, C141).
		return outcome{kind: outcomeSpendHeld, after: result.RetryAfter, code: result.Kind}
	case "capacity_exhausted", "tenant_unavailable":
		return retry(result.Kind, result.RetryAfter)
	case "invalid_request":
		return outcome{kind: outcomeFailed, code: result.Kind}
	}
	if stop := blocking(result.Kind); stop != nil {
		return s.failure(stop, result.Kind)
	}
	return retry("unsupported_answer", 0)
}

// streamOutcome maps how a job's stream ended to the item's outcome.
func (s *Service) streamOutcome(result streamResult, err error) outcome {
	if err != nil {
		return s.failure(err, "stream")
	}
	switch result.End {
	case streamDone, streamFinished:
		return done()
	case streamLockLost:
		return outcome{kind: outcomeLockLost}
	case streamUnknownJob:
		return retry("unknown_job", 0)
	case streamExhausted:
		return retry("stream_exhausted", 0)
	case streamPaused:
		return outcome{kind: outcomeHistoryPaused, after: result.After, code: "history_paused"}
	case streamSpendHeld:
		// The server keeps the job queued; the item asks again when the hold ends, and a ticket request
		// finds the same job (the enqueue is idempotent), without a try or an attempt spent.
		return outcome{kind: outcomeSpendHeld, after: result.After, code: "llm_budget_reached"}
	}
	switch result.Code {
	case "lease_lost", "worker_error", "not_requesting_device", "worker_silent":
		// The API requeues a retryable job; the next attempt streams it again.
		return retry(result.Code, 0)
	}
	return outcome{kind: outcomeFailed, code: result.Code}
}

// decode reads an item's payload; an unreadable one fails the item.
func decode(current *item, into any) (outcome, bool) {
	if err := json.Unmarshal(current.Payload, into); err != nil {
		return outcome{kind: outcomeFailed, code: "invalid_payload"}, false
	}
	return outcome{}, true
}
