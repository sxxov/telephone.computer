package sync

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"time"
	"unicode/utf16"

	"telephone.computer/connector-runtime/localmatrix"
)

// Remember this (P3-18, C127): the user long-presses a message and asks for a
// memory of it. The API records a content-free request; this device streams
// that message's window to a worker with priority, named by the request id,
// and the worker's extraction cites the message (C22: the text reaches the
// server only inside that job).
//
// The service learns of requests from the API's list of open ones, read
// when it starts and on every Resume hint, never on a timer. Each request of
// one of this service's chats becomes a remember item in the durable queue,
// worked in its own lane (rememberLane) so it waits behind neither a live
// window that is streaming nor a history import. The item's payload holds
// ids and the window's descriptor, never message text.

// rememberKeyIDMax bounds a request id inside an idempotency key: the key
// column holds at most 160 characters, and a longer id is hashed.
const rememberKeyIDMax = 128

// rememberPayload is a remember item: the request, the message it names,
// the window built for it and, once enqueued, its job.
type rememberPayload struct {
	RequestID       string     `json:"requestId"`
	SourceMessageID string     `json:"sourceMessageId"`
	Descriptor      descriptor `json:"descriptor"`
	Identity        string     `json:"identity,omitempty"`
	JobID           string     `json:"jobId,omitempty"`
}

// rememberKey is the idempotency key of a request's item, so a request
// listed again is not queued again.
func rememberKey(requestID string) string {
	if len(requestID) <= rememberKeyIDMax {
		return rememberKeyPrefix + requestID
	}
	sum := sha256.Sum256([]byte(requestID))
	return rememberKeyPrefix + "sha256:" + hex.EncodeToString(sum[:])
}

// validID reports whether the API accepts value as an id (MAX_OPAQUE_ID_LENGTH, in UTF-16 units).
func validID(value string) bool {
	units := len(utf16.Encode([]rune(value)))
	return units >= 1 && units <= maxSourceIDLength
}

// rememberLoop reads the open requests when the service starts and whenever
// Resume asks for it, and waits for the next hint in between. A failed read
// is tried again after a backoff, or sooner on a hint.
func (s *Service) rememberLoop() {
	defer s.workers.Done()
	failures := 0
	for first := true; s.ctx.Err() == nil; first = false {
		var retryAt time.Time
		if !first {
			s.working()
		}
		if !s.blocked() {
			if s.learnRemembered(s.ctx) {
				failures = 0
			} else {
				retryAt = s.clock.Now().Add(backoff(failures))
				failures++
			}
		}
		// The first read is the one Start counted as work.
		s.done()
		s.sleepUntil(s.wakeRemember, retryAt)
	}
}

// learnRemembered reads the open requests and queues those of this
// service's chats. It reports false when the read failed and should be tried
// again; an answer the checklist acts on is recorded there instead.
func (s *Service) learnRemembered(ctx context.Context) bool {
	listed, err := s.api.openRemembers(ctx)
	if err == nil && listed.Kind != "requests" {
		if err = blocking(listed.Kind); err == nil {
			err = errUnsupported
		}
	}
	if err == nil {
		err = s.takeRemembered(ctx, listed.Items[:min(len(listed.Items), rememberListMax)])
	}
	if err == nil {
		return true
	}
	var stop errBlocked
	if errors.As(err, &stop) {
		s.answerSeen(stop.kind)
		return true
	}
	if ctx.Err() == nil {
		code := "request_failed"
		if errors.Is(err, errUnsupported) {
			code = "unsupported_answer"
		}
		s.log("sync.remember_fetch_failed", Fields{"code": code})
	}
	return false
}

// ownRemembered keeps the listed requests whose chat is one of this
// service's, with those chats' scopes. A request of another network's chat,
// of a chat this device does not have, or with ids the API would not accept
// is left out.
func (s *Service) ownRemembered(ctx context.Context, listed []rememberRequest) (map[string]localmatrix.ChatScope, []rememberRequest, error) {
	scopes := map[string]localmatrix.ChatScope{}
	ours := make([]rememberRequest, 0, len(listed))
	for _, request := range listed {
		if !validID(request.RequestID) || !validID(request.SourceMessageID) {
			continue
		}
		if _, known := scopes[request.ChatKey]; !known {
			local, found, err := localmatrix.ReadLocalChat(ctx, s.cfg.Readers, request.ChatKey)
			if err != nil {
				return nil, nil, err
			}
			if !found || local.Network != s.cfg.Network {
				continue
			}
			scopes[request.ChatKey] = local.ChatScope
		}
		ours = append(ours, request)
	}
	return scopes, ours, nil
}

// takeRemembered queues the listed requests of this service's chats in one
// transaction, and wakes the remember lane when any is new.
func (s *Service) takeRemembered(ctx context.Context, listed []rememberRequest) error {
	scopes, ours, err := s.ownRemembered(ctx, listed)
	if err != nil {
		return err
	}
	if ignored := len(listed) - len(ours); ignored > 0 {
		s.log("sync.remember_ignored", Fields{"count": ignored})
	}
	added, err := s.queueRemembered(ctx, scopes, ours)
	if err != nil || added == 0 {
		return err
	}
	s.log("sync.remember_learned", Fields{"count": added})
	signal(s.wakeLanes[rememberWake])
	s.activity.notify()
	s.changed()
	return nil
}

// queueRemembered adds an item for each request not queued before, and the
// chat rows the items run against. It returns how many items it added.
func (s *Service) queueRemembered(ctx context.Context, scopes map[string]localmatrix.ChatScope, requests []rememberRequest) (int, error) {
	if len(requests) == 0 {
		return 0, nil
	}
	for _, scope := range scopes {
		if _, err := s.chats.ensure(ctx, scope); err != nil {
			return 0, err
		}
	}
	txn, err := s.cfg.Writer.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin remember requests: %w", err)
	}
	defer txn.Rollback()
	added, now := 0, s.clock.Now()
	for _, request := range requests {
		payload := rememberPayload{RequestID: request.RequestID, SourceMessageID: request.SourceMessageID}
		fresh, err := s.queue.enqueueOnce(ctx, txn, kindRemember, request.ChatKey, rememberKey(request.RequestID), payload, now)
		if err != nil {
			return 0, err
		}
		if fresh {
			added++
		}
	}
	if err := txn.Commit(); err != nil {
		return 0, fmt.Errorf("commit remember requests: %w", err)
	}
	return added, nil
}

// rememberWindow builds the target's window as it is now. Unlike a live
// window it is not narrowed to the messages the owner's tenant lacks: the
// user asked to remember a message the tenant may already hold. The payload
// records the window's descriptor; a window that differs from the one a job
// was enqueued for is described afresh, without that job. It is not ok when
// the item ends here: the message is not on this device any more, or the
// read failed.
func (s *Service) rememberWindow(ctx context.Context, current *item, state chatState, payload *rememberPayload) (window, outcome, bool) {
	w, ok, err := s.targetWindow(ctx, state.Scope, payload.SourceMessageID)
	if err != nil {
		return window{}, s.failure(err, "local_read"), false
	}
	if !ok {
		s.log("sync.remember_unavailable", Fields{"chatKey": state.Key, "kind": "target_missing"})
		return window{}, done(), false
	}
	if payload.Identity != "" && payload.Descriptor == w.descriptor() {
		return w, outcome{}, true
	}
	payload.Descriptor, payload.Identity, payload.JobID = w.descriptor(), w.Identity, ""
	if err := s.queue.save(ctx, current.ID, *payload); err != nil {
		return window{}, s.failure(err, "queue_write"), false
	}
	return w, outcome{}, true
}

// runRemember enqueues a remember window's job and streams it.
func (s *Service) runRemember(ctx context.Context, current *item, state chatState) outcome {
	var payload rememberPayload
	if result, ok := decode(current, &payload); !ok {
		return result
	}
	w, result, ok := s.rememberWindow(ctx, current, state, &payload)
	if !ok {
		return result
	}
	enqueued, err := s.api.enqueueRememberWindow(ctx, state.Key, payload.Descriptor, payload.RequestID)
	if err != nil {
		return s.failure(err, "enqueue")
	}
	if enqueued.JobID == "" {
		return s.rememberAnswer(state.Key, enqueued.answer)
	}
	if payload.JobID != enqueued.JobID {
		payload.JobID = enqueued.JobID
		if err := s.queue.save(ctx, current.ID, payload); err != nil {
			return s.failure(err, "queue_write")
		}
	}
	session := &streamSession{service: s, chat: state.Scope, feed: jobFeed{
		first: func(context.Context) (window, error) { return w, nil },
	}}
	result = s.streamOutcome(s.streamJob(ctx, enqueued.JobID, session))
	if result.kind == outcomeFailed && (result.code == "source_changed" || result.code == "invalid_window") {
		// Nothing was committed. There is nothing to replan: the next
		// attempt builds the window again as it is then.
		return retry(result.code, 0)
	}
	if result.kind == outcomeDone && session.streamed.Load() > 0 {
		s.log("sync.remember_streamed", Fields{"chatKey": state.Key, "jobId": enqueued.JobID, "count": len(w.Rows)})
	}
	return result
}

// rememberAnswer maps an enqueue answer that names no job to an outcome:
// a request the API no longer has open is dropped, the rest are a live
// window's.
func (s *Service) rememberAnswer(chatKey string, result answer) outcome {
	if result.Kind == "remember_unavailable" {
		s.log("sync.remember_unavailable", Fields{"chatKey": chatKey, "kind": "request_closed"})
		return done()
	}
	return s.enqueueAnswer(result)
}
