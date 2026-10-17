package sync

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
)

// Planning: the planner loop turns each changed chat's unplanned
// observations into queue items, and moves the chat's planned cursor in the
// same transaction, so every observation is planned exactly once even
// across a kill.

// planLoop plans dirty chats as they come due; at start every chat is dirty.
func (s *Service) planLoop() {
	defer s.workers.Done()
	if err := s.markAllDirty(); err != nil {
		s.recordError("plan_scan")
	}
	s.done()
	for s.ctx.Err() == nil {
		keys, due := s.takeDue(s.clock.Now())
		if len(keys) == 0 {
			s.sleepUntil(s.wakePlanner, due)
			continue
		}
		s.planChats(keys)
		s.done()
	}
}

// recent is a chat to plan and its activity key (localmatrix.ChatActivity).
type recent struct {
	key, activity string
}

// byRecency orders chats by the source time of their newest message, newest first, and by key
// for equal activity, so the newest conversations are planned first, and are memorised first (BP-04).
// A chat whose activity cannot be read is planned last, in key order, and the failure is recorded.
func (s *Service) byRecency(keys []string) []recent {
	chats := make([]recent, len(keys))
	for index, key := range keys {
		activity, err := localmatrix.ChatActivity(s.ctx, s.cfg.Readers, key)
		if err != nil && s.ctx.Err() == nil {
			s.log("sync.activity_failed", Fields{"chatKey": key})
			s.recordError("plan_order")
		}
		chats[index] = recent{key: key, activity: activity}
	}
	slices.SortFunc(chats, func(a, b recent) int {
		return cmp.Or(cmp.Compare(b.activity, a.activity), cmp.Compare(a.key, b.key))
	})
	return chats
}

// planChats plans each taken chat, the newest first; takeDue counted the pass as work.
func (s *Service) planChats(keys []string) {
	for _, chat := range s.byRecency(keys) {
		key := chat.key
		if s.ctx.Err() != nil {
			return
		}
		if err := s.planChat(s.ctx, key, chat.activity); err != nil && s.ctx.Err() == nil {
			s.log("sync.plan_failed", Fields{"chatKey": key})
			s.recordError("plan")
			s.markDirty(key, s.clock.Now().Add(retryBase))
		}
	}
}

func (s *Service) markDirty(key string, at time.Time) {
	s.mu.Lock()
	if current, pending := s.dirty[key]; !pending || at.Before(current) {
		s.dirty[key] = at
	}
	s.mu.Unlock()
}

// takeDue removes and returns the chats due at now, and the next due time.
// Taking any counts as work until the pass is done, so a drain never sees
// the chats gone before their plans are written.
func (s *Service) takeDue(now time.Time) ([]string, time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var due time.Time
	keys := []string{}
	for key, at := range s.dirty {
		if !at.After(now) {
			keys = append(keys, key)
			delete(s.dirty, key)
		} else if due.IsZero() || at.Before(due) {
			due = at
		}
	}
	if len(keys) > 0 {
		s.busy++
	}
	return keys, due
}

func (s *Service) markAllDirty() error {
	after := ""
	for {
		page, err := localmatrix.ListLocalChats(s.ctx, s.cfg.Readers, s.cfg.Network, after, localmatrix.MaxChatRows)
		if err != nil {
			return err
		}
		for _, chat := range page {
			s.markDirty(chat.Key, time.Time{})
		}
		if len(page) < localmatrix.MaxChatRows {
			return nil
		}
		after = page[len(page)-1].Key
	}
}

// planChat plans one chat's unplanned observations: a backlog larger than a
// live window becomes a history run, anything less a live window once it is
// due. A chat no paid group funded is planned again when it may be asked
// again: at its recheck, or at once when the app's hint unparks it. activity is
// the chat's activity key, kept with its row for the history lane's order.
func (s *Service) planChat(ctx context.Context, key, activity string) error {
	local, found, err := localmatrix.ReadLocalChat(ctx, s.cfg.Readers, key)
	if err != nil || !found || local.Network != s.cfg.Network {
		return err
	}
	head, err := localmatrix.ChatHead(ctx, s.cfg.Readers, local.ChatScope)
	if err != nil {
		return err
	}
	current, known, err := s.chats.read(ctx, key)
	if err != nil || (known && head <= current.PlannedThrough) || head == 0 {
		return err
	}
	if !known {
		if current, err = s.chats.ensure(ctx, local.ChatScope); err != nil {
			return err
		}
	}
	if err := s.chats.setActivity(ctx, key, activity); err != nil {
		return err
	}
	now := s.clock.Now()
	if current.EligibleAfter > millis(now) {
		s.markDirty(key, time.UnixMilli(current.EligibleAfter))
		return nil
	}
	rows, err := localmatrix.ReadChatRows(ctx, s.cfg.Readers, local.ChatScope, current.PlannedThrough, head, readPage)
	if err != nil {
		return err
	}
	if !backlog(rows) {
		decision := planLive(local.ChatScope, current.PlannedThrough, rows, now)
		if !decision.Ready {
			s.markDirty(key, decision.Due)
			return nil
		}
		return s.commitPlan(ctx, current, decision.Plan, kindWindow)
	}
	result, err := s.planHistory(ctx, local.ChatScope, current.PlannedThrough, head, rows)
	if err != nil {
		return err
	}
	if result.Through < head {
		s.markDirty(key, time.Time{})
	}
	return s.commitPlan(ctx, current, result, kindHistory)
}

// backlog reports more pending messages than one live window takes.
func backlog(rows []localmatrix.ChatRow) bool {
	if len(rows) >= readPage {
		return true
	}
	count := 0
	for _, row := range rows {
		if streamable(row) {
			count++
		}
	}
	return count > LiveWindowMaxMessages
}

// planHistory plans up to one run of windows from the first page onward.
func (s *Service) planHistory(ctx context.Context, chat localmatrix.ChatScope, after, head int64, rows []localmatrix.ChatRow) (plan, error) {
	planner := newHistoryPlanner(chat, s.cfg.Location, after, s.cfg.Limits.HistoryRunWindows)
	for {
		for _, row := range rows {
			if !planner.add(row) {
				return planner.finish(), nil
			}
		}
		if len(rows) < readPage || planner.consumed >= head {
			return planner.finish(), nil
		}
		var err error
		rows, err = localmatrix.ReadChatRows(ctx, s.cfg.Readers, chat, planner.consumed, head, readPage)
		if err != nil {
			return plan{}, err
		}
		if len(rows) == 0 {
			return planner.finish(), nil
		}
	}
}

// commitPlan enqueues a plan's items and moves the chat's cursor in one
// transaction; a pass that lost the race to another changes nothing.
func (s *Service) commitPlan(ctx context.Context, chat chatState, result plan, kind itemKind) error {
	edits, err := s.editItems(ctx, chat.Scope, result.Edits)
	if err != nil {
		return err
	}
	deletes, err := s.deleteItems(ctx, chat.Scope, result.Removals)
	if err != nil {
		return err
	}
	txn, err := s.cfg.Writer.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin sync plan: %w", err)
	}
	defer txn.Rollback()
	moved, err := s.chats.advance(ctx, txn, chat.Key, chat.PlannedThrough, result.Through)
	if err != nil || !moved {
		return err
	}
	now := s.clock.Now()
	if len(result.Windows) > 0 {
		key, payload := windowItem(result, kind)
		due := now
		if kind == kindHistory {
			// A chat whose history is paused does not ask the API about each new run.
			due = time.UnixMilli(max(millis(now), chat.HistoryAfter))
		}
		if err := s.queue.enqueue(ctx, txn, kind, chat.Key, key, payload, due); err != nil {
			return err
		}
	}
	for _, change := range append(edits, deletes...) {
		if err := s.queue.enqueue(ctx, txn, change.kind, chat.Key, change.key, change.payload, now); err != nil {
			return err
		}
	}
	if err := txn.Commit(); err != nil {
		return fmt.Errorf("commit sync plan: %w", err)
	}
	s.log("sync.planned", Fields{"chatKey": chat.Key, "kind": string(kind), "count": len(result.Windows),
		"edits": len(edits), "deletes": len(deletes)})
	s.wakeAllLanes()
	s.changed()
	return nil
}

// windowItem is the queue item of a live window or a history run.
func windowItem(result plan, kind itemKind) (string, any) {
	if kind == kindWindow {
		w := result.Windows[0]
		return "window:" + w.Identity, windowPayload{Descriptor: w.descriptor(), Identity: w.Identity}
	}
	run := historyPayload{Windows: make([]descriptor, len(result.Windows))}
	identity := sha256.New()
	for index, w := range result.Windows {
		run.Windows[index] = w.descriptor()
		identity.Write([]byte(w.Identity))
		for _, row := range w.Rows {
			if row.Kind == localmatrix.ChatRowMessage {
				run.Fetched++
			}
		}
	}
	run.Discovered = run.Fetched
	return "history:" + hex.EncodeToString(identity.Sum(nil)), run
}

type changeItem struct {
	kind    itemKind
	key     string
	payload changePayload
}

// editItems reports the edits whose original message was planned in an
// earlier window: their streams carry the original parts and the edit
// (P2-07), in the order the device observed the edits (P2-13).
func (s *Service) editItems(ctx context.Context, chat localmatrix.ChatScope, edits []edit) ([]changeItem, error) {
	items := []changeItem{}
	for _, planned := range edits {
		w, ok, err := s.editWindow(ctx, chat, planned.Row)
		if err != nil {
			return nil, err
		}
		if !ok || w.FromSeq >= planned.WindowFrom {
			continue
		}
		window := w.descriptor()
		items = append(items, changeItem{kind: kindEdit, key: "edit:" + w.Identity, payload: changePayload{
			SourceMessageID: planned.Row.MessageID, Kind: "edit", Revision: planned.Row.RevisionID,
			RevisionOrder: planned.Row.Sequence, Digest: w.Digest, Window: &window, EditSequence: planned.Row.Sequence,
		}})
	}
	return items, nil
}

// editWindow is an edit job's window: the message's original parts, then the edit.
func (s *Service) editWindow(ctx context.Context, chat localmatrix.ChatScope, editRow localmatrix.ChatRow) (window, bool, error) {
	parts, err := localmatrix.ReadChatOriginal(ctx, s.cfg.Readers, chat, editRow.MessageID)
	if err != nil || len(parts) == 0 || parts[len(parts)-1].Sequence >= editRow.Sequence || editRow.Removed {
		return window{}, false, err
	}
	rows := append(parts, editRow)
	return buildWindow(chat, parts[0].Sequence, editRow.Sequence, rows), true, nil
}

// deleteItems reports every removal; its digest is the one-event window of
// the delete, which never leaves the device (P2-07).
func (s *Service) deleteItems(ctx context.Context, chat localmatrix.ChatScope, removals []localmatrix.ChatRow) ([]changeItem, error) {
	items := []changeItem{}
	for _, removal := range removals {
		revision, err := localmatrix.LatestRevision(ctx, s.cfg.Readers, chat, removal.MessageID, removal.Sequence)
		if err != nil {
			return nil, err
		}
		if revision == "" {
			revision = originalRevision
		}
		w := buildWindow(chat, removal.Sequence, removal.Sequence, []localmatrix.ChatRow{removal})
		items = append(items, changeItem{kind: kindDelete, key: "delete:" + w.Identity, payload: changePayload{
			SourceMessageID: removal.MessageID, Kind: "delete_message", Revision: revision, Digest: w.Digest,
		}})
	}
	return items, nil
}

// originalRevision is ORIGINAL_REVISION: the revision of a never-edited message.
const originalRevision = "original"
