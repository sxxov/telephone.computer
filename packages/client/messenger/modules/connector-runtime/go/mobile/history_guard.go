package mobile

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

// The history chunk guard (W1, C131, C150). The connector's history queue
// (upstream, private) takes its first notification, downloads the blob it names
// and, when that fails, asks again at once, leaving every later chunk behind
// it: one blob WhatsApp no longer has held the whole import at 0% and hammered
// the media host. The guard sits on the media client, which the connector does
// not own: it spaces the asks for a chunk, and for a chunk that is gone it
// removes the queued notification (so the queue goes on to the next chunk) and
// asks the phone to send it again. It never holds a chunk's content; it knows
// the blob's path, the notification's id and key, and counts.

var errHistoryChunkGivenUp = errors.New("history chunk is no longer available")

type chunkOutcome int

const (
	outcomeNone chunkOutcome = iota
	outcomeStored
	outcomeGone
	outcomeFailed
	outcomeOffline
)

// historyChunk is one chunk the phone announced.
type historyChunk struct {
	path      string
	messageID types.MessageID
	mediaKey  []byte
	attempts  int
	// gone, failed and offline count the asks that ended each way.
	gone, failed, offline int
	last                  chunkOutcome
	lastAt                time.Time
	givenUp               bool
}

// historyCounters keep what the setup checklist reads: the furthest progress
// WhatsApp reported for the history, and the chunks given up. They live in the
// bridge's key-value table, so a kill of the app keeps them.
type historyCounters interface {
	load(ctx context.Context) (progress, unavailable int64, err error)
	store(ctx context.Context, progress, unavailable int64) error
}

type historyGuard struct {
	accountID, bridgeID string
	db                  *sql.DB
	counters            historyCounters
	receipt             func(ctx context.Context, id types.MessageID, key []byte) error
	note                func(event, code string)
	sleep               func(ctx context.Context, wait time.Duration) error
	now                 func() time.Time

	mu          sync.Mutex
	base        http.RoundTripper
	chunks      map[string]*historyChunk
	order       []string
	progress    int64
	unavailable int64
}

func newHistoryGuard(accountID, bridgeID string, db *sql.DB, counters historyCounters, base http.RoundTripper) *historyGuard {
	return &historyGuard{
		accountID: accountID, bridgeID: bridgeID, db: db, counters: counters, base: base,
		chunks: make(map[string]*historyChunk), sleep: sleepContext, now: time.Now,
		receipt: func(context.Context, types.MessageID, []byte) error { return errors.New("no connection to ask") },
		note:    func(string, string) {},
	}
}

func sleepContext(ctx context.Context, wait time.Duration) error {
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// restore reads the counters back after the app started again.
func (guard *historyGuard) restore(ctx context.Context) error {
	progress, unavailable, err := guard.counters.load(ctx)
	if err != nil {
		return fmt.Errorf("read history counters: %w", err)
	}
	guard.mu.Lock()
	guard.progress, guard.unavailable = progress, unavailable
	guard.mu.Unlock()
	return nil
}

// RoundTrip passes a request through, and for a chunk the phone announced it
// spaces the asks and gives the chunk up when it is gone.
func (guard *historyGuard) RoundTrip(request *http.Request) (*http.Response, error) {
	guard.mu.Lock()
	chunk, base := guard.chunks[request.URL.Path], guard.base
	guard.mu.Unlock()
	if chunk == nil {
		return base.RoundTrip(request)
	}
	if err := guard.beforeAsk(request.Context(), chunk); err != nil {
		if errors.Is(err, errHistoryChunkGivenUp) {
			// whatsmeow asks again after any transport error, five times with
			// pauses; an answer of 410 ends the download at once.
			return &http.Response{StatusCode: http.StatusGone, Status: "410 Gone", Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1,
				Header: http.Header{}, Body: http.NoBody, Request: request}, nil
		}
		return nil, err
	}
	response, err := base.RoundTrip(request)
	guard.afterAsk(chunk, response, err)
	return response, err
}

// historyBackoff is the wait after problems failed asks.
func historyBackoff(problems int) time.Duration {
	return historyChunkBackoff[min(max(problems-1, 0), len(historyChunkBackoff)-1)]
}

func (guard *historyGuard) beforeAsk(ctx context.Context, chunk *historyChunk) error {
	guard.mu.Lock()
	if chunk.attempts > 0 && chunk.last == outcomeStored {
		// Asked again after a blob that arrived: it would not decrypt or store.
		chunk.failed++
		chunk.last = outcomeFailed
	}
	gone := chunk.givenUp || chunk.gone >= historyChunkGoneLimit || chunk.failed >= historyChunkFailureLimit
	var wait time.Duration
	if chunk.attempts > 0 {
		wait = historyBackoff(chunk.gone+chunk.failed+chunk.offline) - guard.now().Sub(chunk.lastAt)
	}
	guard.mu.Unlock()
	if gone {
		return guard.giveUp(ctx, chunk)
	}
	if wait > 0 {
		return guard.sleep(ctx, wait)
	}
	return nil
}

func (guard *historyGuard) afterAsk(chunk *historyChunk, response *http.Response, err error) {
	guard.mu.Lock()
	defer guard.mu.Unlock()
	chunk.attempts++
	chunk.lastAt = guard.now()
	switch {
	case err != nil:
		chunk.offline++
		chunk.last = outcomeOffline
	case response.StatusCode == http.StatusOK:
		chunk.last = outcomeStored
	case response.StatusCode == http.StatusForbidden || response.StatusCode == http.StatusNotFound || response.StatusCode == http.StatusGone:
		chunk.gone++
		chunk.last = outcomeGone
	case response.StatusCode == http.StatusTooManyRequests:
		chunk.offline++
		chunk.last = outcomeOffline
	default:
		chunk.failed++
		chunk.last = outcomeFailed
	}
}

// giveUp removes the chunk's queued notification so the queue goes on to the
// next one, counts it as unavailable and asks the phone to send it again. It
// returns the error the refused ask answers with.
func (guard *historyGuard) giveUp(ctx context.Context, chunk *historyChunk) error {
	guard.mu.Lock()
	done := chunk.givenUp
	guard.mu.Unlock()
	if done {
		return errHistoryChunkGivenUp
	}
	removeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := guard.dropQueued(removeCtx, chunk.path); err != nil {
		guard.note("history.chunk_drop_failed", "queue_unreadable")
		return fmt.Errorf("remove the lost history chunk from the queue: %w", err)
	}
	guard.mu.Lock()
	chunk.givenUp = true
	guard.unavailable++
	progress, unavailable := guard.progress, guard.unavailable
	guard.mu.Unlock()
	if err := guard.counters.store(removeCtx, progress, unavailable); err != nil {
		guard.note("history.counter_unwritten", "store_failed")
	}
	guard.note("history.chunk_unavailable", "gone")
	go guard.askAgain(context.WithoutCancel(ctx), chunk.messageID, chunk.mediaKey)
	return errHistoryChunkGivenUp
}

// askAgain asks the phone to upload a given-up chunk once more; the answer is
// a new notification, with a new blob, through the ordinary queue.
func (guard *historyGuard) askAgain(ctx context.Context, id types.MessageID, key []byte) {
	ctx, cancel := context.WithTimeout(ctx, historyReceiptTimeout)
	defer cancel()
	if err := guard.receipt(ctx, id, key); err != nil {
		guard.note("history.resend_not_asked", "receipt_failed")
		return
	}
	guard.note("history.resend_asked", "ok")
}

// dropQueued deletes the connector's queued notifications for a blob path.
func (guard *historyGuard) dropQueued(ctx context.Context, path string) error {
	rows, err := guard.db.QueryContext(ctx, `SELECT rowid, data FROM whatsapp_history_sync_notification WHERE bridge_id=? AND user_login_id=?`,
		guard.bridgeID, guard.accountID)
	if err != nil {
		return err
	}
	var drop []int64
	for rows.Next() {
		var rowid int64
		var data []byte
		var notice waE2E.HistorySyncNotification
		if err := rows.Scan(&rowid, &data); err != nil {
			return errors.Join(err, rows.Close())
		}
		if proto.Unmarshal(data, &notice) == nil && pathOf(notice.GetDirectPath()) == path {
			drop = append(drop, rowid)
		}
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	for _, rowid := range drop {
		if _, err := guard.db.ExecContext(ctx, `DELETE FROM whatsapp_history_sync_notification WHERE rowid=?`, rowid); err != nil {
			return err
		}
	}
	return nil
}

// pathOf is the URL path of a notification's direct path, which is what a
// download request for it carries.
func pathOf(directPath string) string {
	parsed, err := url.Parse(directPath)
	if err != nil {
		return ""
	}
	return parsed.Path
}

// noticed hears a history sync notification the phone sent: it remembers the
// blob so asks for it are guarded, and keeps the furthest progress. It reports
// whether the event was a history notification.
func (guard *historyGuard) noticed(ctx context.Context, event *events.Message) bool {
	notice := event.Message.GetProtocolMessage().GetHistorySyncNotification()
	if notice == nil || !event.Info.IsFromMe {
		return false
	}
	guard.raiseProgress(ctx, notice)
	path := pathOf(notice.GetDirectPath())
	if notice.InitialHistBootstrapInlinePayload != nil || path == "" {
		return true
	}
	guard.mu.Lock()
	defer guard.mu.Unlock()
	if _, known := guard.chunks[path]; known {
		return true
	}
	guard.chunks[path] = &historyChunk{path: path, messageID: event.Info.ID, mediaKey: append([]byte(nil), notice.MediaKey...)}
	guard.order = append(guard.order, path)
	if len(guard.order) > historyGuardTracked {
		delete(guard.chunks, guard.order[0])
		guard.order = guard.order[1:]
	}
	return true
}

// raiseProgress keeps the furthest progress of the history chunks proper
// (recent and full): the first bootstrap and the name lists say nothing about
// how much of the history has come.
func (guard *historyGuard) raiseProgress(ctx context.Context, notice *waE2E.HistorySyncNotification) {
	if notice.Progress == nil || (notice.GetSyncType() != waE2E.HistorySyncType_RECENT && notice.GetSyncType() != waE2E.HistorySyncType_FULL) {
		return
	}
	progress := min(int64(*notice.Progress), 100)
	guard.mu.Lock()
	raised := progress > guard.progress
	if raised {
		guard.progress = progress
	}
	unavailable := guard.unavailable
	guard.mu.Unlock()
	if raised && guard.counters.store(ctx, progress, unavailable) != nil {
		guard.note("history.counter_unwritten", "store_failed")
	}
}

// kvCounters keep the counters in the bridge's key-value table, one pair of
// keys for each link of an account: a new link starts again from zero.
type kvCounters struct {
	db                  *sql.DB
	bridgeID, accountID string
	linkedAt            int64
}

func (counters kvCounters) key(name string) string {
	return "telephone.history_" + name + "." + counters.accountID + "." + strconv.FormatInt(counters.linkedAt, 10)
}

func (counters kvCounters) load(ctx context.Context) (progress, unavailable int64, err error) {
	for name, into := range map[string]*int64{"progress": &progress, "unavailable": &unavailable} {
		var value string
		switch err = counters.db.QueryRowContext(ctx, `SELECT value FROM kv_store WHERE bridge_id=? AND key=?`, counters.bridgeID, counters.key(name)).Scan(&value); {
		case errors.Is(err, sql.ErrNoRows):
			err = nil
		case err != nil:
			return 0, 0, err
		default:
			if *into, err = strconv.ParseInt(value, 10, 64); err != nil {
				return 0, 0, err
			}
		}
	}
	// A link of this account before this one left its counters behind.
	_, err = counters.db.ExecContext(ctx, `DELETE FROM kv_store WHERE bridge_id=? AND key LIKE ? AND key NOT LIKE ?`,
		counters.bridgeID, "telephone.history_%."+counters.accountID+".%", "%."+counters.accountID+"."+strconv.FormatInt(counters.linkedAt, 10))
	return progress, unavailable, err
}

func (counters kvCounters) store(ctx context.Context, progress, unavailable int64) error {
	for name, value := range map[string]int64{"progress": progress, "unavailable": unavailable} {
		if _, err := counters.db.ExecContext(ctx, `INSERT INTO kv_store (bridge_id, key, value) VALUES (?, ?, ?)
			ON CONFLICT (bridge_id, key) DO UPDATE SET value=excluded.value`,
			counters.bridgeID, counters.key(name), strconv.FormatInt(value, 10)); err != nil {
			return err
		}
	}
	return nil
}
