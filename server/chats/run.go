package chats

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"telephone.computer/server/authz"
	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/server/suggest"
	"telephone.computer/server/vector"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
)

// recallMax is how many of a chat's active memories, nearest the window, extraction is offered: more than the twenty
// or so its prompt's budget for priors shows (ingest's priorBytesMax), which keeps the nearest that fit.
const recallMax = 50

// runLaneKey names a chat's lane: its user's and its key.
type runLaneKey struct{ user, chat string }

// runLane serializes a chat's runs: a slot of one, which a run holds from its first read to its last commit.
type runLane struct {
	slot  chan struct{}
	holds int
}

// run runs the window w to its end, detached from the call, and ends its flight with what it made.
func (s *Service) run(ctx context.Context, key admitFlightKey, f *admitFlight, w work, g authz.Grant, r admitReservation) {
	o := outcome{failed: answerPending(pendingRetry)}
	var begun replica.Passes
	defer func() { s.endAdmit(key, f, r, o, begun) }()
	ctx, cancel := context.WithTimeout(ctx, processTimeout)
	defer cancel()
	release, err := s.enterLane(ctx, runLaneKey{key.user, w.ChatKey})
	if err == nil {
		defer release()
		o, err = s.runWindow(ctx, w, g)
	}
	switch kind := llm.ReadFailureKind(err); {
	case err == nil && w.Remember != "":
		// a Remember's answer copies the file to the bucket itself (replica.Hold), and keeps no landing
	case err == nil:
		begun = s.copies.CountPasses()
	case kind == llm.SpendLimited:
		s.logger.WarnContext(ctx, WaitsForSpend, logging.Attr.LogErr(err))
		o = outcome{failed: answerPending(spendRetry)}
	case errors.Is(err, database.ErrNotTruncated):
		// an erasing finish, or a replay's checkpoint, committed and did not truncate the WAL: the retry runs it again
		s.logger.ErrorContext(ctx, store.NotScrubbed, logging.Attr.LogErrClass(err))
		o = outcome{failed: answerPending(pendingRetry)}
	default:
		s.logger.ErrorContext(ctx, NotProcessed, logging.Attr.LogErrClass(err))
		o = outcome{failed: answerPending(pendingRetry)}
	}
}

func (s *Service) enterLane(ctx context.Context, k runLaneKey) (func(), error) {
	s.mu.Lock()
	l := s.lanes[k]
	if l == nil {
		l = &runLane{slot: make(chan struct{}, 1)}
		s.lanes[k] = l
	}
	l.holds++
	s.mu.Unlock()
	leave := func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if l.holds--; l.holds == 0 {
			delete(s.lanes, k)
		}
	}
	select {
	case l.slot <- struct{}{}:
		return func() { <-l.slot; leave() }, nil
	case <-ctx.Done():
		leave()
		return nil, ctx.Err()
	}
}

// runWindow makes the window in its lane from the receipt, when the tenant file holds one (for a Remember, one that
// still answers it: readRememberReceipt), or else by the pipeline and the tenant transaction; then the control
// transaction. Before the pipeline, the memories citing an earlier revision of a message the window holds at a later
// one (an edit, ME-3) are invalidated (invalidateMemories), so extraction is not shown them as priors and makes them
// again from the new text, and is shown what they alone superseded.
func (s *Service) runWindow(ctx context.Context, w work, g authz.Grant) (outcome, error) {
	f, release, err := s.tenants.Open(ctx, w.Tenant)
	if err != nil {
		return outcome{}, err
	}
	defer s.releaseFile(ctx, release)
	var o outcome
	var found bool
	var fresh []ingest.Message
	var edited []string
	if err := f.Read(ctx, func(tx *sql.Tx) (err error) {
		q := tenantdb.New(tx)
		if w.Remember != "" {
			o, _, found, err = readRememberReceipt(ctx, q, w.Key)
		} else {
			o, found, err = readReceipt(ctx, q, w.Key)
		}
		if err != nil {
			return err
		}
		if found {
			o.summary.Marked, err = listMarked(ctx, q, w.ChatKey, listMessageIDs(w.Messages))
			return err
		}
		if fresh, w.Context, err = readFresh(ctx, q, w.Window); err != nil {
			return err
		}
		edited, err = listEditedMemories(ctx, q, w.ChatKey, fresh)
		return err
	}); err != nil {
		return outcome{}, err
	}
	if len(edited) > 0 {
		inv := suggest.Invalidation{Chat: suggest.Chat{Owner: w.Tenant, Key: w.ChatKey}, Memories: true,
			Messages: listRevised(fresh)}
		if err := s.runInvalidation(ctx, inv, suggest.Edited, func() error {
			return f.Write(ctx, func(tx *sql.Tx) error {
				return invalidateMemories(ctx, tenantdb.New(tx), edited)
			})
		}); err != nil {
			return outcome{}, err
		}
	}
	if !found {
		if o, err = s.makeMemories(ctx, f, w, g, fresh); err != nil {
			return outcome{}, err
		}
	}
	if o, err = s.commitControl(ctx, w, o, g.At()); err != nil || !found {
		return o, err
	}
	// A window answered from its receipt may be the retry of a run whose finish committed and whose checkpoint did not
	// (security condition 1), so it checkpoints control.db before it answers.
	if err := s.control.Checkpoint(ctx); err != nil {
		return outcome{}, fmt.Errorf("%w: %w", database.ErrNotTruncated, err)
	}
	return o, nil
}

// makeMemories runs the pipeline over the window's fresh messages, unless there are none, and commits the tenant
// transaction. A window the model failed for good (it refused, or answered unusably twice) is committed as failed,
// with no memory, so it is not tried again. A memory citing a message DeleteSource named while the pipeline ran, or
// superseding a memory a delete took meanwhile, is left out (filterUndeleted): the delete commits first and the
// window drops it, or the window commits first and the delete then deletes it (RFC §7.3), since the file's one writer
// orders the two. A Remember's receipt replaces its earlier run's, every memory of which was deleted. The tenant
// transaction runs inside an invalidation (runInvalidation), decided from the pipeline's result so none spans a model
// call: of the chat's memories when the window supersedes one or is an edit window, of each message carrying a later
// revision as a target, whatever the window's kind, and of each flagged message a message replies to.
func (s *Service) makeMemories(ctx context.Context, f *database.File, w work, g authz.Grant, fresh []ingest.Message) (
	outcome, error,
) {
	var result ingest.Result
	failed := false
	// marked covers every message the device sent, the ones the processed set skipped too, so a second device marks them
	ids := listMessageIDs(w.Messages)
	if len(fresh) > 0 {
		w.Messages = fresh
		var err error
		result, err = ingest.RunPipeline(ctx, s.models, w.Window, makeRecall(f, w.ChatKey))
		switch kind := llm.ReadFailureKind(err); {
		case kind == llm.Refused || kind == llm.InvalidOutput:
			s.logger.WarnContext(ctx, FailedForGood, logging.Attr.LogErr(err))
			result, failed = ingest.Result{}, true
		case err != nil:
			return outcome{}, err
		}
	}
	o := outcome{summary: &apiv1.WindowSummary{}, flagged: result.Replyable, space: g.Space(),
		messages: int64(len(fresh))}
	edit := w.kind == apiv1.WindowKind_WINDOW_KIND_EDIT
	supersedes := slices.ContainsFunc(result.Memories, func(m ingest.Memory) bool { return len(m.Supersedes) > 0 })
	revised := listRevised(fresh)
	inv := suggest.Invalidation{Chat: suggest.Chat{Owner: w.Tenant, Key: w.ChatKey}, Memories: edit || supersedes,
		Messages: revised}
	for _, m := range fresh {
		if m.ReplyTo != "" {
			inv.Messages = append(inv.Messages, m.ReplyTo)
		}
	}
	// an edit window, or a target's edit in any window, erases the options written from the old words
	removal := suggest.Superseded
	if edit || len(revised) > 0 {
		removal = suggest.Edited
	}
	err := s.runInvalidation(ctx, inv, removal, func() error {
		return f.Write(ctx, func(tx *sql.Tx) error {
			q := tenantdb.New(tx)
			kept, err := filterUndeleted(ctx, q, w.ChatKey, result.Memories)
			if err != nil {
				return err
			}
			o.summary.Memories = uint32(len(kept))
			for _, m := range kept {
				if err := addMemory(ctx, q, w.Window, result, m, g.At()); err != nil {
					return err
				}
			}
			for _, m := range fresh {
				if err := q.AddProcessed(ctx, tenantdb.AddProcessedParams{
					ChatKey: w.ChatKey, MessageID: m.ID, Revision: m.Revision, Failed: failed,
				}); err != nil {
					return err
				}
			}
			if o.summary.Marked, err = listMarked(ctx, q, w.ChatKey, ids); err != nil {
				return err
			}
			o.committed = readCommitTime()
			if w.Remember != "" {
				if err := q.DropReceipt(ctx, w.Key); err != nil {
					return err
				}
			}
			if err := q.AddReceipt(ctx, tenantdb.AddReceiptParams{
				WindowKey: w.Key, ChatKey: w.ChatKey, Kind: w.kind, SpaceID: g.Space(),
				Messages: int64(len(fresh)), Memories: int64(len(kept)), CommittedAt: o.committed,
			}); err != nil {
				return err
			}
			for i, id := range result.Replyable {
				if err := q.AddReceiptReplyable(ctx, tenantdb.AddReceiptReplyableParams{
					WindowKey: w.Key, Position: int64(i), MessageID: id,
				}); err != nil {
					return err
				}
			}
			return nil
		})
	})
	return o, err
}

func addMemory(ctx context.Context, q *tenantdb.Queries, w ingest.Window, result ingest.Result, m ingest.Memory,
	at time.Time,
) error {
	id := uuid.NewString()
	if err := q.AddMemory(ctx, tenantdb.AddMemoryParams{
		ID: id, ChatKey: w.ChatKey, WindowKey: w.Key, Content: m.Content, Speaker: m.Speaker,
		Subject: m.Subject, SourceStart: m.SourceStart.UnixMilli(), SourceEnd: m.SourceEnd.UnixMilli(),
		Vector: vector.Encode(m.Vector), Model: result.Model, Prompt: result.Prompt, CreatedAt: at.UnixMilli(),
	}); err != nil {
		return err
	}
	for _, source := range m.Sources {
		if err := q.AddCitation(ctx, tenantdb.AddCitationParams{
			MemoryID: id, MessageID: source.Message, Revision: source.Revision,
		}); err != nil {
			return err
		}
	}
	for _, prior := range m.Supersedes {
		n, err := q.Supersede(ctx, tenantdb.SupersedeParams{SupersededID: prior, ChatKey: w.ChatKey})
		if err == nil && n > 0 {
			err = q.AddSupersession(ctx, tenantdb.AddSupersessionParams{MemoryID: id, SupersededID: prior})
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// commitControl applies w's control effects, as its run or its receipt o made them, once: it records the window as
// applied, counts its messages against o's Space's period holding at, and flags the messages o's classification says
// need a reply, on the group every member shares. It returns o answering with every flag of w's messages, any member's,
// and when the window's effects were applied, in Unix milliseconds: now, or the first time.
func (s *Service) commitControl(ctx context.Context, w work, o outcome, at time.Time) (outcome, error) {
	chat := suggest.Chat{Owner: w.Tenant, Key: w.ChatKey}
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		committed := readCommitTime()
		n, err := q.CommitWindow(ctx, controldb.CommitWindowParams{UserID: w.Tenant, WindowKey: w.Key,
			CommittedAt: committed})
		if err != nil {
			return err
		}
		if n == 0 {
			committed, err = q.ReadWindowCommitted(ctx, controldb.ReadWindowCommittedParams{UserID: w.Tenant,
				WindowKey: w.Key})
			if err != nil {
				return err
			}
		} else {
			start, _ := FindAdmitPeriod(at)
			if err := q.CountSpaceUsage(ctx, controldb.CountSpaceUsageParams{
				SpaceID: o.space, Period: start.UnixMilli(), Messages: o.messages,
			}); err != nil {
				return err
			}
			if err := suggest.MarkReplyable(ctx, tx, chat, o.flagged); err != nil {
				return err
			}
		}
		o.committed = max(o.committed, committed)
		o.summary.Replyable, err = suggest.ListReplyable(ctx, tx, chat, listMessageIDs(w.Messages))
		return err
	})
	return o, err
}

// makeRecall returns the window's ContextFn over its tenant file f: the chat's active memories, nearest query first,
// at most recallMax.
func makeRecall(f *database.File, chat string) ingest.ContextFn {
	return func(ctx context.Context, query []float32) ([]ingest.Prior, error) {
		var rows []tenantdb.ListActiveMemoriesRow
		if err := f.Read(ctx, func(tx *sql.Tx) (err error) {
			rows, err = tenantdb.New(tx).ListActiveMemories(ctx, chat)
			return err
		}); err != nil {
			return nil, err
		}
		near := make([]float64, len(rows))
		order := make([]int, len(rows))
		for i, row := range rows {
			near[i], order[i] = vector.MeasureCosine(query, vector.Decode(row.Vector)), i
		}
		slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(near[b], near[a]) })
		priors := make([]ingest.Prior, 0, min(len(order), recallMax))
		for _, i := range order[:min(len(order), recallMax)] {
			row := rows[i]
			priors = append(priors, ingest.Prior{ID: row.ID, Content: row.Content, SpeakerRef: row.Speaker,
				SubjectRef: row.Subject, SourceStart: time.UnixMilli(row.SourceStart)})
		}
		return priors, nil
	}
}

// invalidateMemories turns the memories ids names inactive for good, through q, as an edit of a message they cite does
// (ME-3): they stay, as history, and replace nothing (Unsupersede), so each memory one of them superseded that no
// memory left supersedes is current again, as forgetMemories makes it. A memory that superseded one of them keeps
// doing so, which the app shows as its Replaced by (ME-2); a later delete of it leaves that one inactive, as
// Reinstate passes over what an edit invalidated.
func invalidateMemories(ctx context.Context, q *tenantdb.Queries, ids []string) error {
	replaced, err := q.ListSupersededBy(ctx, ids)
	if err != nil {
		return err
	}
	if err := q.Unsupersede(ctx, ids); err != nil {
		return err
	}
	if err := q.Invalidate(ctx, ids); err != nil {
		return err
	}
	return q.Reinstate(ctx, replaced)
}

// readFresh returns the window's messages, in order, that are not deleted and were processed at no revision as late as
// theirs: a message at an earlier revision than one processed, from a device that has not seen the edit, is left out.
// A Remember's message is kept however it was processed at its own revision, unless it is deleted or was processed at
// a later one: its old text, which an edit invalidated, makes no memory again (C10). read is the window's context
// bundle without its deleted messages, which a device that has not seen the delete still carries: nothing is extracted
// from them, but the model reads them, so they go too (RFC §7.3).
func readFresh(ctx context.Context, q *tenantdb.Queries, w ingest.Window) (fresh, read []ingest.Message,
	err error,
) {
	ids := make([]string, len(w.Messages))
	for i, m := range w.Messages {
		ids[i] = m.ID
	}
	done, err := q.ListProcessed(ctx, tenantdb.ListProcessedParams{ChatKey: w.ChatKey, Ids: ids})
	if err != nil {
		return nil, nil, err
	}
	for _, m := range w.Context {
		ids = append(ids, m.ID)
	}
	deleted, err := q.ListDeleted(ctx, tenantdb.ListDeletedParams{ChatKey: w.ChatKey, Ids: ids})
	if err != nil {
		return nil, nil, err
	}
	for _, m := range w.Messages {
		// a revision processed as late as m's, or for a Remember's message, one later than its own
		stale := func(p tenantdb.ListProcessedRow) bool {
			if m.ID == w.Remember {
				return p.MessageID == m.ID && isEarlier(m.Revision, p.Revision)
			}
			return p.MessageID == m.ID && !isEarlier(p.Revision, m.Revision)
		}
		if !slices.Contains(deleted, m.ID) && !slices.ContainsFunc(done, stale) {
			fresh = append(fresh, m)
		}
	}
	for _, m := range w.Context {
		if !slices.Contains(deleted, m.ID) {
			read = append(read, m)
		}
	}
	return fresh, read, nil
}

// listEditedMemories returns the ids of the chat's memories citing a message of fresh at an earlier revision than
// fresh holds it at: an edit's old text.
func listEditedMemories(ctx context.Context, q *tenantdb.Queries, chat string, fresh []ingest.Message) ([]string,
	error,
) {
	revisions := map[string]string{}
	for _, m := range fresh {
		if m.Revision != "" {
			revisions[m.ID] = m.Revision
		}
	}
	if len(revisions) == 0 {
		return nil, nil
	}
	cited, err := q.ListCiting(ctx, tenantdb.ListCitingParams{ChatKey: chat, Ids: slices.Collect(maps.Keys(revisions))})
	if err != nil {
		return nil, err
	}
	var stale []string
	for _, c := range cited {
		if isEarlier(c.Revision, revisions[c.MessageID]) && !slices.Contains(stale, c.MemoryID) {
			stale = append(stale, c.MemoryID)
		}
	}
	return stale, nil
}

// listRevised returns the ids of fresh's messages that carry a revision: each an edit (ME-3), which a live window
// carries as often as an edit window does, and whose options were written from the old words.
func listRevised(fresh []ingest.Message) []string {
	var revised []string
	for _, m := range fresh {
		if m.Revision != "" {
			revised = append(revised, m.ID)
		}
	}
	return revised
}

// isEarlier reports whether revision a of a message is earlier than b. A revision is the time of the message's last
// edit in milliseconds, in decimal, or "" as first sent, which is earliest; so a shorter number is earlier, once any
// leading zeros go, and one as long compares as text.
func isEarlier(a, b string) bool {
	a, b = strings.TrimLeft(a, "0"), strings.TrimLeft(b, "0")
	if len(a) != len(b) {
		return len(a) < len(b)
	}
	return a < b
}

// filterUndeleted returns the memories of made, in order, that cite no message of the chat that is deleted and
// supersede no prior memory a delete took meanwhile: the model wrote such a one having read the prior, which may quote
// what was deleted. Every prior the model is shown exists as the run reads it (llm refuses a supersession of any
// other), so one gone at the commit was deleted since.
func filterUndeleted(ctx context.Context, q *tenantdb.Queries, chat string, made []ingest.Memory) ([]ingest.Memory,
	error,
) {
	var cited, priors []string
	for _, m := range made {
		for _, source := range m.Sources {
			cited = append(cited, source.Message)
		}
		priors = append(priors, m.Supersedes...)
	}
	var deleted, extant []string
	var err error
	if len(cited) > 0 {
		if deleted, err = q.ListDeleted(ctx, tenantdb.ListDeletedParams{ChatKey: chat, Ids: cited}); err != nil {
			return nil, err
		}
	}
	if len(priors) > 0 {
		if extant, err = q.ListExtant(ctx, priors); err != nil {
			return nil, err
		}
	}
	var kept []ingest.Memory
	for _, m := range made {
		if !slices.ContainsFunc(m.Sources, func(s ingest.Source) bool { return slices.Contains(deleted, s.Message) }) &&
			!slices.ContainsFunc(m.Supersedes, func(id string) bool { return !slices.Contains(extant, id) }) {
			kept = append(kept, m)
		}
	}
	return kept, nil
}
