package sync

import (
	"context"
	"errors"
	"slices"

	"telephone.computer/connector-runtime/localmatrix"
)

// errWindowChanged: the window cannot be built as planned any more.
var errWindowChanged = errors.New("planned window changed")

// rebuild reads a planned window again: the streamable rows of its range.
func (s *Service) rebuild(ctx context.Context, chat localmatrix.ChatScope, from, through int64) (window, error) {
	rows := []localmatrix.ChatRow{}
	after := from - 1
	for after < through {
		page, err := localmatrix.ReadChatRows(ctx, s.cfg.Readers, chat, after, through, readPage)
		if err != nil {
			return window{}, err
		}
		for _, row := range page {
			if streamable(row) {
				rows = append(rows, row)
			}
		}
		if len(page) < readPage {
			break
		}
		after = page[len(page)-1].Sequence
	}
	return buildWindow(chat, from, through, rows), nil
}

// runWindow enqueues a live window's job and streams it (P2-03).
func (s *Service) runWindow(ctx context.Context, current *item, state chatState) outcome {
	var payload windowPayload
	if result, ok := decode(current, &payload); !ok {
		return result
	}
	w, err := s.rebuild(ctx, state.Scope, payload.Descriptor.FromSeq, payload.Descriptor.ThroughSeq)
	if err != nil {
		return s.failure(err, "local_read")
	}
	if w.Identity != payload.Identity || w.Digest != payload.Descriptor.Digest {
		// A message of the window was removed or rewritten after planning.
		return s.replan(ctx, current, state, payload)
	}
	enqueued, err := s.api.enqueueWindow(ctx, state.Key, payload.Descriptor)
	if err != nil {
		return s.failure(err, "enqueue")
	}
	if enqueued.JobID == "" {
		return s.enqueueAnswer(enqueued.answer)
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
	result := s.streamOutcome(s.streamJob(ctx, enqueued.JobID, session))
	if result.kind == outcomeFailed && (result.code == "source_changed" || result.code == "invalid_window") {
		// Nothing was committed: plan the window again as it is now (P2-07).
		return s.replan(ctx, current, state, payload)
	}
	return result
}

// replan replaces a live window whose messages changed: the same range
// without removed messages and without messages edited since (their edits
// are reported and re-extracted on their own). It is a new window with a
// new digest, so a new job.
func (s *Service) replan(ctx context.Context, current *item, state chatState, payload windowPayload) outcome {
	w, err := s.rebuild(ctx, state.Scope, payload.Descriptor.FromSeq, payload.Descriptor.ThroughSeq)
	if err != nil {
		return s.failure(err, "local_read")
	}
	kept := w.Rows[:0:0]
	for _, row := range w.Rows {
		latest, err := localmatrix.LatestEdit(ctx, s.cfg.Readers, state.Scope, row.MessageID)
		if err != nil {
			return s.failure(err, "local_read")
		}
		if latest <= payload.Descriptor.ThroughSeq {
			kept = append(kept, row)
		}
	}
	replacement := buildWindow(state.Scope, payload.Descriptor.FromSeq, payload.Descriptor.ThroughSeq, kept)
	if replacement.Identity == payload.Identity {
		// The change has not reached this device yet; try again later.
		return retry("source_changed", 0)
	}
	txn, err := s.cfg.Writer.BeginTx(ctx, nil)
	if err != nil {
		return s.failure(err, "queue_write")
	}
	defer txn.Rollback()
	if len(kept) > 0 {
		next := windowPayload{Descriptor: replacement.descriptor(), Identity: replacement.Identity}
		if err := s.queue.enqueue(ctx, txn, kindWindow, state.Key, "window:"+replacement.Identity, next, s.clock.Now()); err != nil {
			return s.failure(err, "queue_write")
		}
	}
	if err := txn.Commit(); err != nil {
		return s.failure(err, "queue_write")
	}
	s.log("sync.window_replanned", Fields{"chatKey": state.Key, "count": len(kept)})
	return done()
}

// runHistory starts a history run (P2-08) and streams its jobs in order,
// each window as its worker asks for it. A window that can no longer be
// built as planned is answered window_unavailable, so the rest still process.
func (s *Service) runHistory(ctx context.Context, current *item, state chatState) outcome {
	var payload historyPayload
	if result, ok := decode(current, &payload); !ok {
		return result
	}
	started, err := s.api.startHistoryRun(ctx, state.Key, payload)
	if err != nil {
		return s.failure(err, "history_run")
	}
	if started.Kind != "created" && started.Kind != "existing" {
		return s.enqueueAnswer(started.answer)
	}
	session := &streamSession{service: s, chat: state.Scope, feed: jobFeed{
		next: func(ctx context.Context, index int64, want descriptor) (window, bool, error) {
			if index < 0 || index >= int64(len(payload.Windows)) || payload.Windows[index] != want {
				return window{}, false, nil
			}
			w, err := s.rebuild(ctx, state.Scope, want.FromSeq, want.ThroughSeq)
			if err != nil {
				return window{}, false, err
			}
			return w, w.Digest == want.Digest, nil
		},
	}}
	for _, job := range started.Jobs {
		if slices.Contains(payload.Done, job.JobID) {
			continue
		}
		result := s.streamOutcome(s.streamJob(ctx, job.JobID, session))
		if result.kind != outcomeDone && result.kind != outcomeFailed {
			return result
		}
		if result.kind == outcomeFailed {
			// The API counts the job's windows failed; the run goes on.
			s.log("sync.history_job_failed", Fields{"jobId": job.JobID, "code": result.code})
		}
		payload.Done = append(payload.Done, job.JobID)
		if err := s.queue.save(ctx, current.ID, payload); err != nil {
			return s.failure(err, "queue_write")
		}
	}
	s.log("sync.history_streamed", Fields{"chatKey": state.Key, "count": session.streamed})
	return done()
}

// runEdit reports an edit (P2-07, P2-13) and streams its job: the message's
// original parts, then the edit.
func (s *Service) runEdit(ctx context.Context, current *item, state chatState) outcome {
	var payload changePayload
	if result, ok := decode(current, &payload); !ok {
		return result
	}
	rows, err := localmatrix.ReadChatRows(ctx, s.cfg.Readers, state.Scope, payload.EditSequence-1, payload.EditSequence, 1)
	if err != nil {
		return s.failure(err, "local_read")
	}
	if len(rows) != 1 || rows[0].Kind != localmatrix.ChatRowEdit {
		return done()
	}
	w, ok, err := s.editWindow(ctx, state.Scope, rows[0])
	if err != nil {
		return s.failure(err, "local_read")
	}
	if !ok || w.Digest != payload.Digest {
		// The message was removed since; its delete is reported instead.
		return done()
	}
	reported, err := s.api.sourceChange(ctx, state.Key, payload)
	if err != nil {
		return s.failure(err, "source_change")
	}
	switch reported.Kind {
	case "recorded", "rejected":
		// Invalidated without re-extraction, or older than the current revision.
		return done()
	}
	if reported.JobID == "" {
		return s.enqueueAnswer(reported.answer)
	}
	session := &streamSession{service: s, chat: state.Scope, feed: jobFeed{
		first: func(context.Context) (window, error) { return w, nil },
	}}
	return s.streamOutcome(s.streamJob(ctx, reported.JobID, session))
}

// runDelete reports a delete; it runs as a control job without the device.
func (s *Service) runDelete(ctx context.Context, current *item, state chatState) outcome {
	var payload changePayload
	if result, ok := decode(current, &payload); !ok {
		return result
	}
	reported, err := s.api.sourceChange(ctx, state.Key, payload)
	if err != nil {
		return s.failure(err, "source_change")
	}
	switch reported.Kind {
	case "enqueued", "existing", "recorded", "rejected":
		return done()
	}
	return s.enqueueAnswer(reported.answer)
}
