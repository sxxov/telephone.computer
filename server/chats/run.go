package chats

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/binary"
	"math"
	"slices"
	"time"

	"github.com/google/uuid"

	"telephone.computer/server/authz"
	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
	"telephone.computer/server/replica"
	controldb "telephone.computer/server/store/control/gen"
	tenantdb "telephone.computer/server/store/tenant/gen"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sqltx"
)

// recallMax is how many of a chat's active memories, nearest the window, extraction is offered: more than the twenty
// or so its prompt's budget for priors shows (ingest's priorBytesMax), which keeps the nearest that fit.
const recallMax = 50

// laneKey names a chat's lane: its user's and its key.
type laneKey struct{ user, chat string }

// lane serializes a chat's runs: a slot of one, which a run holds from its first read to its last commit.
type lane struct {
	slot  chan struct{}
	holds int
}

// run runs the window w to its end, detached from the call, and ends its flight with what it made.
func (s *Service) run(ctx context.Context, key flightKey, f *flight, w work, g authz.Grant, r reservation) {
	o := outcome{failed: pending(pendingRetry)}
	var begun replica.Passes
	defer func() { s.end(key, f, r, o, begun) }()
	ctx, cancel := context.WithTimeout(ctx, processTimeout)
	defer cancel()
	release, err := s.enter(ctx, laneKey{key.user, w.ChatKey})
	if err == nil {
		defer release()
		o, err = s.process(ctx, w, g)
	}
	switch kind := llm.KindOf(err); {
	case err == nil && w.Remember != "":
		// a Remember's answer copies the file to the bucket itself (replica.Hold), and keeps no landing
	case err == nil:
		begun = s.copies.Begun()
	case kind == llm.SpendLimited:
		s.logger.WarnContext(ctx, WaitsForSpend, logging.Attr.Err(err))
		o = outcome{failed: pending(spendRetry)}
	default:
		s.logger.ErrorContext(ctx, NotProcessed, logging.Attr.ErrClass(err))
		o = outcome{failed: pending(pendingRetry)}
	}
}

// enter waits for the chat's lane, until ctx ends, and returns its release.
func (s *Service) enter(ctx context.Context, k laneKey) (func(), error) {
	s.mu.Lock()
	l := s.lanes[k]
	if l == nil {
		l = &lane{slot: make(chan struct{}, 1)}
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

// process makes the window in its lane: from the receipt, when the tenant file holds one (for a Remember, one that
// still answers it: remembered), or else by the pipeline and the tenant transaction; then the control transaction.
// Before the pipeline, a write invalidates the memories citing an earlier revision of a message the window holds at a
// later one (an edit, ME-3): they stay, as history, inactive, so extraction is not shown them as priors and makes them
// again from the new text, and what they alone superseded is current again (invalidate), which it is shown.
func (s *Service) process(ctx context.Context, w work, g authz.Grant) (outcome, error) {
	f, release, err := s.tenants.Open(ctx, w.Tenant)
	if err != nil {
		return outcome{}, err
	}
	defer s.let(ctx, release)
	var o outcome
	var found bool
	var fresh []ingest.Message
	var edited []string
	if err := f.Read(ctx, func(tx *sql.Tx) (err error) {
		q := tenantdb.New(tx)
		if w.Remember != "" {
			o, _, found, err = remembered(ctx, q, w.Key)
		} else {
			o, found, err = readReceipt(ctx, q, w.Key)
		}
		if err != nil || found {
			return err
		}
		if fresh, w.Context, err = unprocessed(ctx, q, w.Window); err != nil {
			return err
		}
		edited, err = superseded(ctx, q, w.ChatKey, fresh)
		return err
	}); err != nil {
		return outcome{}, err
	}
	if len(edited) > 0 {
		if err := f.Write(ctx, func(tx *sql.Tx) error {
			return invalidate(ctx, tenantdb.New(tx), edited)
		}); err != nil {
			return outcome{}, err
		}
	}
	if !found {
		if o, err = s.make(ctx, f, w, g, fresh); err != nil {
			return outcome{}, err
		}
	}
	committed, err := s.apply(ctx, w.Tenant, w.Key, o.space, o.messages, g.At())
	o.committed = max(o.committed, committed)
	return o, err
}

// make runs the pipeline over the window's fresh messages, unless there are none, and commits the tenant transaction:
// the memories, a processed row per fresh message and the receipt. A window the model failed for good (it refused, or
// answered unusably twice) is committed as failed, with no memory, so it is not tried again. A memory citing a message
// DeleteSource named while the pipeline ran, or superseding a memory a delete took meanwhile, is left out (undeleted):
// the delete commits first and the window drops it, or the window commits first and the delete then deletes it (RFC
// §7.3), since the file's one writer orders the two. A Remember's receipt replaces its earlier run's, every memory of
// which was deleted.
func (s *Service) make(ctx context.Context, f *sqltx.File, w work, g authz.Grant, fresh []ingest.Message) (
	outcome, error,
) {
	var result ingest.Result
	failed := false
	if len(fresh) > 0 {
		w.Messages = fresh
		var err error
		result, err = ingest.Process(ctx, s.models, w.Window, recall(f, w.ChatKey))
		switch kind := llm.KindOf(err); {
		case kind == llm.Refused || kind == llm.InvalidOutput:
			s.logger.WarnContext(ctx, FailedForGood, logging.Attr.Err(err))
			result, failed = ingest.Result{}, true
		case err != nil:
			return outcome{}, err
		}
	}
	o := outcome{summary: &apiv1.WindowSummary{Replyable: result.Replyable}, space: g.Space(),
		messages: int64(len(fresh))}
	err := f.Write(ctx, func(tx *sql.Tx) error {
		q := tenantdb.New(tx)
		kept, err := undeleted(ctx, q, w.ChatKey, result.Memories)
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
		o.committed = commitTime()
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
	return o, err
}

// addMemory writes one memory of the window w, its citations, and the prior memories it supersedes, made at.
func addMemory(ctx context.Context, q *tenantdb.Queries, w ingest.Window, result ingest.Result, m ingest.Memory,
	at time.Time,
) error {
	id := uuid.NewString()
	if err := q.AddMemory(ctx, tenantdb.AddMemoryParams{
		ID: id, ChatKey: w.ChatKey, WindowKey: w.Key, Content: m.Content, Speaker: m.Speaker,
		Subject: m.Subject, SourceStart: m.SourceStart.UnixMilli(), SourceEnd: m.SourceEnd.UnixMilli(),
		Vector: encodeVector(m.Vector), Model: result.Model, Prompt: result.Prompt, CreatedAt: at.UnixMilli(),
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

// apply commits the control transaction of user's window keyed key, once: it records the window as applied and counts
// its messages against space's period holding at. It returns when the window's effects were applied, in Unix
// milliseconds: now, or the first time.
func (s *Service) apply(ctx context.Context, user, key, space string, messages int64, at time.Time) (int64, error) {
	var committed int64
	err := s.control.Write(ctx, func(tx *sql.Tx) error {
		q := controldb.New(tx)
		committed = commitTime()
		n, err := q.CommitWindow(ctx, controldb.CommitWindowParams{UserID: user, WindowKey: key, CommittedAt: committed})
		if err != nil {
			return err
		}
		if n == 0 {
			committed, err = q.WindowCommitted(ctx, controldb.WindowCommittedParams{UserID: user, WindowKey: key})
			return err
		}
		start, _ := Period(at)
		return q.CountSpaceUsage(ctx, controldb.CountSpaceUsageParams{
			SpaceID: space, Period: start.UnixMilli(), Messages: messages,
		})
	})
	return committed, err
}

// commitTime is now in Unix milliseconds, read inside the transaction it stamps, which tells a row from before the
// boot.
func commitTime() int64 { return time.Now().UnixMilli() }

// recall is the window's ContextFn over its tenant file f: the chat's active memories, nearest query first, at most
// recallMax.
func recall(f *sqltx.File, chat string) ingest.ContextFn {
	return func(ctx context.Context, query []float32) ([]ingest.Prior, error) {
		var rows []tenantdb.ActiveMemoriesRow
		if err := f.Read(ctx, func(tx *sql.Tx) (err error) {
			rows, err = tenantdb.New(tx).ActiveMemories(ctx, chat)
			return err
		}); err != nil {
			return nil, err
		}
		near := make([]float64, len(rows))
		order := make([]int, len(rows))
		for i, row := range rows {
			near[i], order[i] = cosine(query, decodeVector(row.Vector)), i
		}
		slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(near[b], near[a]) })
		priors := make([]ingest.Prior, 0, min(len(order), recallMax))
		for _, i := range order[:min(len(order), recallMax)] {
			row := rows[i]
			priors = append(priors, ingest.Prior{ID: row.ID, Text: row.Content, SpeakerRef: row.Speaker,
				SubjectRef: row.Subject, SourceStart: time.UnixMilli(row.SourceStart)})
		}
		return priors, nil
	}
}

// encodeVector is v as memories.vector holds it: little-endian float32s.
func encodeVector(v []float32) []byte {
	b := make([]byte, 0, 4*len(v))
	for _, x := range v {
		b = binary.LittleEndian.AppendUint32(b, math.Float32bits(x))
	}
	return b
}

// decodeVector is encodeVector's inverse.
func decodeVector(b []byte) []float32 {
	v := make([]float32, len(b)/4)
	for i := range v {
		v[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
	}
	return v
}

// cosine is a and b's cosine similarity, 0 when either is zero. Both are llm.EmbeddingDims wide: the stored ones were
// written from the gateway's embeddings, which it checks against that width.
func cosine(a, b []float32) float64 {
	var dot, na, nb float64
	for i := range a {
		dot += float64(a[i]) * float64(b[i])
		na += float64(a[i]) * float64(a[i])
		nb += float64(b[i]) * float64(b[i])
	}
	if na == 0 || nb == 0 {
		return 0
	}
	return dot / math.Sqrt(na*nb)
}
