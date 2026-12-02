// Package chats serves ChatService (RFC §7.3): the device is the durable queue, and UploadWindow turns one window into
// memories, never losing work or doing it twice.
//
// An upload passes, in order:
//   - its key: the server's own DeriveKey of what the upload carries, in place of the window_key the device sent, so
//     no key a device chooses decides anything here. The upload then becomes ingest's Window, since the content path
//     holds no generated code;
//   - authz.Check(Process), which names the funding Space (C48), and control.db's committed_windows row, if any;
//   - an answer from the receipt, when both the tenant file's receipt and that row exist;
//   - admission, in memory: the funding Space's quota for the period, against committed usage and what windows in
//     flight reserved, and a byte budget over the windows held in memory. Each refusal is ResourceExhausted with a
//     Retry-After. A restart forgets reservations, which is harmless: counts are committed with the work;
//   - a single flight per (user, window_key), never the key alone, since a chat's other party knows every input of a
//     key: a duplicate upload joins the run in flight.
//
// The run is detached from the call (context.WithoutCancel, with processTimeout), and serialized per (user, chat), so
// a window reads the processed set and the deleted messages that every window before it in the chat wrote. It drops
// the messages already processed or deleted, and the deleted ones from its context bundle, runs ingest.RunPipeline over
// the rest, and commits one tenant transaction (the
// memories, their citations and supersessions, a processed row per message and the receipt), then one control
// transaction, idempotent on committed_windows (the usage). No transaction spans a model call. A run that finds the
// receipt applies the control transaction from it without asking the model: after a crash between the two, or a
// restore whose control.db copy is older than the tenant file's. A restore whose tenant copy is older makes the window
// again, and committed_windows counts it once.
//
// The answer carries the summary once the run finished within wait_ms, and the receipt only once the bucket holds
// copies of both files taken after both rows committed (RFC §7.2); until then it is pending, with when to upload again.
// That is counted in passes, not timed: once its last commit returns, a run counts each set's passes begun
// (replica.CountPasses), and a later pass of each that copied all it tried holds the window (replica.Status.Holds). A window
// whose rows committed before the boot is held once each set has had such a pass since the boot. Every row the run
// writes is stamped from the Grant's At, the instant the call was admitted, never a device's time.
//
// A message at a later revision than one processed (an edit, ME-3) is fresh, and its run first invalidates the
// memories citing an earlier revision, which stay as history, making current again what they alone superseded
// (invalidate), so extraction makes them again from the new text; one at an earlier revision is left out.
// Remember is a window of one message, keyed apart (RememberKey), that keeps its message however it was processed at
// its own revision and answers the memories it made, from its receipt once it ran. DeleteSource, ClearMemories and
// MemoryService's Delete delete memories whole, in one tenant transaction each, making current again what those
// memories alone superseded (forget), and answer once the file's WAL is truncated into it and the bucket holds the
// file (replica.Hold); they take no lane, since the file's one writer orders each against a window's commit, which
// leaves out a memory citing a deleted message.
// MemoryService (Memories) reads the caller's own memories, which no Space decides.
package chats

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/authz"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/ingest"
	"telephone.computer/server/llm"
	"telephone.computer/server/replica"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	tenantdb "telephone.computer/server/store/tenant/gen"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/window"
)

const (
	// processTimeout bounds one window's run, ingest.RunPipeline and both transactions, whatever the call's own
	// deadline: each model call has its task's timeout, and a window makes a describe or transcribe call per
	// attachment, then four more.
	processTimeout = 5 * time.Minute
	// pendingRetry is when a device uploads a window again whose receipt it was not given: a run takes seconds, and a
	// receipt is given only once a tenant pass that began after it has copied it, every replica.TenantsEvery.
	pendingRetry = replica.TenantsEvery
	// busyRetry is when to upload again a window the byte budget refused: a run in flight frees its bytes in seconds.
	busyRetry = 5 * time.Second
	// spendRetry is when to upload again a window the OpenAI project's spend limit stopped (C143).
	spendRetry = 30 * time.Second
	// bytesMax bounds the content bytes of the windows held in memory at once: three windows of full media
	// (window.MediaBytesMax), on a 256 MB machine whose server otherwise peaks near 45 MB.
	bytesMax = 3 * window.MediaBytesMax
)

// Why an upload is refused. Each refusal wraps one in a *connect.Error of its own.
var (
	ErrQuota = errors.New("the chat's funding Space has used its messages for this period: upload again after " +
		"Retry-After, or upgrade the Space")
	ErrBusy = errors.New("the server holds as many windows as it can: upload again after Retry-After")
)

// What a run logs when a window makes nothing, and when a tenant file does not close.
const (
	// WaitsForSpend is a window the OpenAI project's spend limit stopped, logged at Warn.
	WaitsForSpend = "a window waits for the spend limit"
	// FailedForGood is a window the model refused, or answered unusably twice, logged at Warn.
	FailedForGood = "a window failed for good"
	// NotProcessed is a window any other failure stopped, logged at Error with the error's class alone.
	NotProcessed = "a window was not processed"
	// NotClosed is a tenant file that did not close, logged at Error.
	NotClosed = "a tenant file did not close"
	// NotScrubbed is a tenant file whose WAL a delete did not truncate (scrub), logged at Error.
	NotScrubbed = "a deleted row's WAL was not truncated"
)

// Service serves ChatService.
type Service struct {
	control *database.File
	tenants *store.Tenants
	models  *llm.Gateway
	// copies is the replica, which says when the bucket holds a window; boot is when the server booted.
	copies *replica.Replica
	boot   time.Time
	logger *slog.Logger

	// mu guards what follows: the flights, the lanes, the reservations, the bytes held and the landings. It is never
	// held across a read: admission reads a Space's usage outside it and admits against the read only while the Space's
	// releases are as it found them (admit).
	mu      sync.Mutex
	flights map[admitFlightKey]*admitFlight
	// landings are, for each window a run committed since the boot and no answer has yet given the receipt of, each
	// set's passes begun once its commits returned.
	landings map[admitFlightKey]replica.Passes
	lanes    map[runLaneKey]*runLane
	reserved map[string]int64
	// released counts, by Space, the reservations that runs have released since the boot, each after its commit.
	released map[string]int
	held     int
}

// New returns the Service over control and the tenant files, booted at boot, processing through models, giving
// receipts once copies says the bucket holds them, and logging to logger.
func New(control *database.File, tenants *store.Tenants, boot time.Time, models *llm.Gateway, copies *replica.Replica,
	logger *slog.Logger,
) *Service {
	return &Service{control: control, tenants: tenants, boot: boot, models: models, copies: copies, logger: logger,
		flights: map[admitFlightKey]*admitFlight{}, lanes: map[runLaneKey]*runLane{}, reserved: map[string]int64{},
		released: map[string]int{}, landings: map[admitFlightKey]replica.Passes{}}
}

// DeriveKey returns the window_key the server keys an upload by: shared/window's DeriveKey of what it carries.
func DeriveKey(req apiv1server.UploadWindowRequest) string {
	return window.DeriveKey(req.ChatKey, req.Kind, window.ListSources(req.Messages, readCarried))
}

// readCarried returns what an uploaded message carries, for window.ListSources: its id, its revision and its parts'
// ids, in order.
func readCarried(m apiv1server.WindowMessage) (id, revision string, parts []string) {
	for _, part := range m.Parts {
		parts = append(parts, part.Id)
	}
	return m.Id, m.Revision, parts
}

// UploadWindow admits the window, runs it or joins its run, and answers within wait_ms (RFC §7.3).
func (s *Service) UploadWindow(ctx context.Context, req apiv1server.UploadWindowRequest) (
	*apiv1.UploadWindowResponse, error,
) {
	req.WindowKey = DeriveKey(req)
	user := session.ReadCaller(ctx).User
	key := admitFlightKey{user, req.WindowKey}
	g, committed, err := s.checkGrant(ctx, user, req.ChatKey, req.WindowKey)
	if err != nil {
		return nil, err
	}
	if committed > 0 {
		o, found, err := s.readReceipt(ctx, user, req.WindowKey)
		if err != nil {
			return nil, err
		}
		o.committed = max(o.committed, committed)
		if found && s.hasLanded(key, o) {
			return answerReceipt(o), nil
		}
		if found && s.isCounted(key) {
			return addSummary(answerPending(pendingRetry), o), nil
		}
		// a window whose landing this process does not know runs again: its run finds the receipt and counts one
	}
	f, err := s.admit(ctx, user, req, "", g, committed > 0)
	if err != nil {
		return nil, err
	}
	if req.WaitMs == 0 {
		return answerPending(pendingRetry), nil
	}
	timer := time.NewTimer(time.Duration(req.WaitMs) * time.Millisecond)
	defer timer.Stop()
	select {
	case <-f.done:
		return s.answer(key, f.outcome, nil)
	case <-timer.C:
		return answerPending(pendingRetry), nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// outcome is what a run made: the summary, and the later of its two rows' commit times, in Unix milliseconds; or why
// it made nothing, an answer of its own.
type outcome struct {
	summary   *apiv1.WindowSummary
	committed int64
	failed    *apiv1.UploadWindowResponse
	// space and messages are the receipt's funding Space and the messages it counts there.
	space    string
	messages int64
}

// answer is the call's answer to o, the window key names: the summary, with the receipt once the bucket holds both
// rows.
func (s *Service) answer(key admitFlightKey, o outcome, err error) (*apiv1.UploadWindowResponse, error) {
	switch {
	case err != nil:
		return nil, err
	case o.failed != nil:
		return o.failed, nil
	case s.hasLanded(key, o):
		return answerReceipt(o), nil
	}
	return addSummary(answerPending(pendingRetry), o), nil
}

// answerReceipt returns the answer that gives o's receipt, with its summary.
func answerReceipt(o outcome) *apiv1.UploadWindowResponse {
	return addSummary(&apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Receipt{
		Receipt: &apiv1.WindowReceipt{},
	}}, o)
}

// addSummary adds o's summary to res.
func addSummary(res *apiv1.UploadWindowResponse, o outcome) *apiv1.UploadWindowResponse {
	res.Summary = o.summary
	return res
}

// isCounted reports whether a run since the boot counted the window's landing, which no answer has given the receipt
// of.
func (s *Service) isCounted(key admitFlightKey) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.landings[key]
	return ok
}

// hasLanded reports whether the bucket holds the window o's rows: from before the boot, once each set has had a whole
// pass since; from since, once a pass of each set that began after the run's commits has. Once it does, the window's
// landing is forgotten, since the device that is told forgets the window; another device's upload of it then runs
// again.
func (s *Service) hasLanded(key admitFlightKey, o outcome) bool {
	status := s.copies.ReadStatus()
	if o.committed < s.boot.UnixMilli() {
		return status.Holds(nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	begun, ok := s.landings[key]
	if ok && status.Holds(begun) {
		delete(s.landings, key)
		return true
	}
	return false
}

// answerPending returns the answer that keeps the window on the device for after.
func answerPending(after time.Duration) *apiv1.UploadWindowResponse {
	return &apiv1.UploadWindowResponse{Outcome: &apiv1.UploadWindowResponse_Pending{Pending: &apiv1.WindowPending{
		RetryAfterMs: uint32(after / time.Millisecond),
	}}}
}

// refuseExhausted returns a ResourceExhausted refusal for why, which asks the device to upload again after after.
func refuseExhausted(why error, after time.Duration) error {
	return askRetry(connect.CodeResourceExhausted, why, after)
}

// askRetry returns an error of code for why, which asks the device to call again after after: Retry-After in whole
// seconds, rounded up, and never under one (direct.RetryAfter is what the core reads it with).
func askRetry(code connect.Code, why error, after time.Duration) error {
	err := connect.NewError(code, why)
	err.Meta().Set("Retry-After", strconv.FormatInt(max(1, int64((after+time.Second-1)/time.Second)), 10))
	return err
}

// checkGrant returns authz.Check's Process grant for user's chat, which names its funding Space (C48), and when
// control.db applied the effects of user's window keyed key, in Unix milliseconds, or 0 if it has not.
func (s *Service) checkGrant(ctx context.Context, user, chat, key string) (g authz.Grant, committed int64, err error) {
	err = s.control.Read(ctx, func(tx *sql.Tx) (err error) {
		g, err = authz.Check(ctx, tx, user, authz.Process, authz.Resource{Owner: user, Chat: chat})
		if err != nil {
			return err
		}
		committed, err = controldb.New(tx).ReadWindowCommitted(ctx, controldb.ReadWindowCommittedParams{
			UserID: user, WindowKey: key,
		})
		return err
	})
	return g, committed, err
}

// readReceipt reads user's receipt of the window keyed key from their tenant file, with what it summarises, and whether
// there is one.
func (s *Service) readReceipt(ctx context.Context, user, key string) (o outcome, found bool, err error) {
	f, release, err := s.tenants.Open(ctx, user)
	if err != nil {
		return outcome{}, false, err
	}
	defer s.releaseFile(ctx, release)
	err = f.Read(ctx, func(tx *sql.Tx) (err error) {
		o, found, err = readReceipt(ctx, tenantdb.New(tx), key)
		return err
	})
	return o, found, err
}

// readReceipt reads the receipt of the window keyed key through q.
func readReceipt(ctx context.Context, q *tenantdb.Queries, key string) (outcome, bool, error) {
	r, err := q.ReadReceipt(ctx, key)
	if errors.Is(err, sql.ErrNoRows) {
		return outcome{}, false, nil
	} else if err != nil {
		return outcome{}, false, err
	}
	replyable, err := q.ListReceiptReplyable(ctx, key)
	if err != nil {
		return outcome{}, false, err
	}
	return outcome{summary: &apiv1.WindowSummary{Memories: uint32(r.Memories), Replyable: replyable},
		committed: r.CommittedAt, space: r.SpaceID, messages: r.Messages}, true, nil
}

// work is one window's run: the window as ingest reads it, and its kind, which its receipt keeps.
type work struct {
	ingest.Window
	kind apiv1.WindowKind
}

// buildWork returns the upload as its run reads it, for user: the boundary's one copy of the generated request, since
// the content path holds no generated code.
func buildWork(user string, req apiv1server.UploadWindowRequest) work {
	w := ingest.Window{Tenant: user, Key: req.WindowKey, ChatKey: req.ChatKey, Messages: convertMessages(req.Messages),
		Context: convertMessages(req.Context), Names: map[string]sensitive.Text{}, Self: req.Self}
	for _, p := range req.Participants {
		w.Names[p.Id] = p.Name
	}
	return work{Window: w, kind: req.Kind}
}

// convertMessages converts the upload's messages as ingest reads them.
func convertMessages(in []apiv1server.WindowMessage) []ingest.Message {
	out := make([]ingest.Message, len(in))
	for i, m := range in {
		out[i] = ingest.Message{ID: m.Id, Revision: m.Revision, SentAt: m.SentAt, Sender: m.Sender, ReplyTo: m.ReplyTo}
		for _, part := range m.Parts {
			out[i].Parts = append(out[i].Parts, ingest.Part{Text: part.Text, Media: ingest.Media{
				Type: part.Media.Type, Bytes: part.Media.Data, Seconds: part.Media.Seconds,
			}})
		}
	}
	return out
}

// releaseFile releases a tenant file the call held, logging a close that failed.
func (s *Service) releaseFile(ctx context.Context, release func() error) {
	if err := release(); err != nil {
		s.logger.ErrorContext(ctx, NotClosed, logging.Attr.LogErr(err))
	}
}

// read reads user's tenant file in one transaction, fn's.
func (s *Service) read(ctx context.Context, user string, fn func(*tenantdb.Queries) error) error {
	f, release, err := s.tenants.Open(ctx, user)
	if err != nil {
		return err
	}
	defer s.releaseFile(ctx, release)
	return f.Read(ctx, func(tx *sql.Tx) error { return fn(tenantdb.New(tx)) })
}

// erase deletes from user's tenant file in one transaction, change's, and truncates the WAL (database's Erase), then
// returns once the bucket holds the file (replica.Hold), so that neither the disk nor a restore keeps what it deleted.
// It takes no lane: the file's one writer orders it against a window's commit, which leaves out what it deleted.
func (s *Service) erase(ctx context.Context, user string, change func(*tenantdb.Queries) error) error {
	f, release, err := s.tenants.Open(ctx, user)
	if err != nil {
		return err
	}
	defer s.releaseFile(ctx, release)
	err = f.Erase(ctx, func(tx *sql.Tx) error { return change(tenantdb.New(tx)) })
	switch {
	case err == nil:
		return s.copies.Hold(ctx, user)
	case !errors.Is(err, database.ErrNotTruncated):
		return err
	case ctx.Err() != nil:
		return ctx.Err()
	}
	s.logger.ErrorContext(ctx, NotScrubbed, logging.Attr.LogErr(err))
	return connect.NewError(connect.CodeUnavailable, ErrNotScrubbed)
}

// commitTime is now in Unix milliseconds, read inside the transaction it stamps, which tells a row from before the
// boot.
func commitTime() int64 { return time.Now().UnixMilli() }
