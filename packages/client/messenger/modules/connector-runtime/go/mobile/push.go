package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"sync"
	"time"

	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/notify"
	"telephone.computer/connector-runtime/readmodel"
	devicesync "telephone.computer/connector-runtime/sync"
)

// maxPushWait bounds one push pass. The native host runs a pass inside
// Android's short foreground service (about three minutes) or an expedited
// job (at least one minute guaranteed), so a pass ends well inside either.
const maxPushWait = 50 * time.Second

// A notification cursor is "<sequence>@<armed>": the highest local sequence
// a pass has seen, and the Unix milliseconds when the device armed it.
// Messages the source sent before the arming are history, never news. A
// cursor without "@" (M0) has no such floor.
var pushCursor = regexp.MustCompile(`^(0|[1-9][0-9]{0,18})(?:@(0|[1-9][0-9]{0,15}))?$`)

type notificationCursor struct {
	sequence int64
	armedMs  int64
}

func (cursor notificationCursor) String() string {
	return strconv.FormatInt(cursor.sequence, 10) + "@" + strconv.FormatInt(cursor.armedMs, 10)
}

// parseCursor reads a native host's cursor. An empty one starts at what was
// stored before this runtime opened, with no floor: the host had not armed.
func (runtime *Runtime) parseCursor(text string) (notificationCursor, error) {
	if text == "" {
		return notificationCursor{sequence: runtime.openedSequence}, nil
	}
	parts := pushCursor.FindStringSubmatch(text)
	if parts == nil {
		return notificationCursor{}, errNativeRequest
	}
	sequence, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil {
		return notificationCursor{}, errNativeRequest
	}
	cursor := notificationCursor{sequence: sequence}
	if parts[2] != "" {
		if cursor.armedMs, err = strconv.ParseInt(parts[2], 10, 64); err != nil {
			return notificationCursor{}, errNativeRequest
		}
	}
	return cursor, nil
}

// TakePushNotifications runs one push notification pass (plan064 M0) after a
// push woke the app: it lets the source deliver what it queued while the
// device was away, waiting at most timeoutMs, then returns the newest unread
// incoming messages observed after `after` as one notify.Batch in JSON. The
// native host posts the batch as OS notifications and keeps its cursor for
// the next pass. Content goes nowhere else and is never logged.
func (runtime *Runtime) TakePushNotifications(after string, timeoutMs int) (string, error) {
	cursor, err := runtime.parseCursor(after)
	if err != nil {
		return "", err
	}
	if timeoutMs < 1 || time.Duration(timeoutMs)*time.Millisecond > maxPushWait {
		return "", errNativeRequest
	}
	if runtime.readsClosed.Load() || runtime.readers == nil {
		return "", errors.New("stale or foreign local connector handle")
	}
	changed, stop := runtime.pushWatch.subscribe()
	defer stop()
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeoutMs)*time.Millisecond)
	defer cancel()
	caughtUp := notify.Settle(ctx, notify.SystemClock, runtime.passQuiet(), runtime.wakeSource(ctx), changed)
	return runtime.notificationBatch(cursor, caughtUp, true)
}

// The outcomes the app names itself (notify.OutcomeForeground and
// notify.OutcomeFailed), for the native host's count of push outcomes.
const (
	OutcomeForeground = notify.OutcomeForeground
	OutcomeFailed     = notify.OutcomeFailed
)

// ReadNewNotifications is the pass for messages that arrive while the source
// is already connected (M4b): the same read as a push pass, without waking
// the source or waiting for it. The native host runs it when the store
// changes, under the same lock and cursor as push passes, so a message is
// notified once whichever pass sees it first.
func (runtime *Runtime) ReadNewNotifications(after string) (string, error) {
	cursor, err := runtime.parseCursor(after)
	if err != nil {
		return "", err
	}
	if runtime.readsClosed.Load() || runtime.readers == nil {
		return "", errors.New("stale or foreign local connector handle")
	}
	return runtime.notificationBatch(cursor, true, false)
}

// notificationBatch reads one pass. Only a push pass has a push to name
// (notify.Outcome): it names it from what it read, what the live passes read
// since the previous push pass, and what the Matrix side took from the source
// meanwhile. A live pass leaves all of that to the next push pass.
func (runtime *Runtime) notificationBatch(cursor notificationCursor, caughtUp, push bool) (string, error) {
	var delivered localmatrix.Delivered
	if matrix, ok := runtime.bridge.Matrix.(*localmatrix.Connector); ok && push {
		delivered = matrix.TakeDelivered()
	}
	readCtx, readCancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer readCancel()
	page, err := readmodel.ReadNotifications(readCtx, runtime.readers, readmodel.NotificationQuery{
		Network: runtime.network, After: cursor.sequence, NotBefore: time.UnixMilli(cursor.armedMs),
		Now: time.Now(), Limit: notify.MaxMessages,
	})
	if err != nil {
		return "", readFailure(err)
	}
	if page.CountFailed != nil {
		mediaLog(runtime.network)("push.count_failed", devicesync.Fields{"code": countFailure(page.CountFailed)})
	}
	batch := notify.Build(runtime.network, page, caughtUp)
	batch.Cursor = notificationCursor{sequence: page.Last, armedMs: cursor.armedMs}.String()
	if push {
		batch.Outcome = notify.Outcome(page, runtime.livePasses.take(), delivered, caughtUp)
	} else {
		runtime.livePasses.add(page)
	}
	encoded, err := json.Marshal(batch)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// NotificationCursor arms a notification cursor now: at the newest local
// sequence and the current time. The native host keeps it the first time it
// sees a connection, so passes show only messages sent after that.
func (runtime *Runtime) NotificationCursor() (string, error) {
	if runtime.readsClosed.Load() || runtime.readers == nil {
		return "", errors.New("stale or foreign local connector handle")
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	var newest int64
	if err := runtime.readers.QueryRowContext(ctx, `SELECT COALESCE(MAX(sequence), 0) FROM local_event`).Scan(&newest); err != nil {
		return "", fmt.Errorf("read newest local event: %w", err)
	}
	return notificationCursor{sequence: newest, armedMs: time.Now().UnixMilli()}.String(), nil
}

// sourceCaughtUp closes once every linked WhatsApp account has finished its
// offline sync since it last connected. Instagram and Messenger report only
// that they connected (metaCaughtUp); other sources report no such point, so
// their passes wait only for the store to go quiet.
func (runtime *Runtime) sourceCaughtUp(ctx context.Context) <-chan struct{} {
	if runtime.whatsAppSource == nil {
		return runtime.metaCaughtUp(ctx)
	}
	return runtime.whatsAppSource.caughtUp(ctx)
}

// pushWatch wakes push passes waiting for the store to go quiet.
type pushWatch struct {
	mu      sync.Mutex
	waiters map[chan struct{}]struct{}
}

func (watch *pushWatch) subscribe() (<-chan struct{}, func()) {
	waiter := make(chan struct{}, 1)
	watch.mu.Lock()
	if watch.waiters == nil {
		watch.waiters = make(map[chan struct{}]struct{})
	}
	watch.waiters[waiter] = struct{}{}
	watch.mu.Unlock()
	return waiter, func() {
		watch.mu.Lock()
		delete(watch.waiters, waiter)
		watch.mu.Unlock()
	}
}

// signal never blocks: a waiter that has not taken the last signal keeps it.
func (watch *pushWatch) signal() {
	watch.mu.Lock()
	defer watch.mu.Unlock()
	for waiter := range watch.waiters {
		select {
		case waiter <- struct{}{}:
		default:
		}
	}
}

// sourceOffline records, per linked WhatsApp account, whether whatsmeow
// reported OfflineSyncCompleted since the account last connected: WhatsApp
// has then handed over everything it queued for this device. An account the
// source logged out has nothing more to hand over, so a pass never waits for
// it.
type sourceOffline struct {
	mu        sync.Mutex
	synced    map[string]bool
	loggedOut map[string]bool
	changed   chan struct{}
}

func (offline *sourceOffline) set(accountID string, synced bool) {
	offline.mu.Lock()
	defer offline.mu.Unlock()
	if offline.synced == nil {
		offline.synced = make(map[string]bool)
	}
	offline.synced[accountID] = synced
	offline.wake()
}

// logOut records that the source logged the account out (whatsmeow's
// LoggedOut); linking it again (linked) waits for its offline sync anew.
func (offline *sourceOffline) logOut(accountID string) {
	offline.mu.Lock()
	defer offline.mu.Unlock()
	if offline.loggedOut == nil {
		offline.loggedOut = make(map[string]bool)
	}
	offline.loggedOut[accountID] = true
	offline.wake()
}

// isSynced reports whether the account has synced since it last connected.
func (offline *sourceOffline) isSynced(accountID string) bool {
	offline.mu.Lock()
	defer offline.mu.Unlock()
	return offline.synced[accountID]
}

func (offline *sourceOffline) linked(accountID string) {
	offline.mu.Lock()
	defer offline.mu.Unlock()
	delete(offline.loggedOut, accountID)
}

// wake releases waiters; the caller holds mu.
func (offline *sourceOffline) wake() {
	if offline.changed != nil {
		close(offline.changed)
	}
	offline.changed = make(chan struct{})
}

// wait closes its channel once every account has synced or was logged out;
// it gives up when ctx ends.
func (offline *sourceOffline) wait(ctx context.Context, accountIDs []string) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		for {
			offline.mu.Lock()
			all := true
			for _, accountID := range accountIDs {
				all = all && (offline.synced[accountID] || offline.loggedOut[accountID])
			}
			if offline.changed == nil {
				offline.changed = make(chan struct{})
			}
			changed := offline.changed
			offline.mu.Unlock()
			if all {
				close(done)
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-changed:
			}
		}
	}()
	return done
}

// livePasses keeps what the live passes read until the next push pass takes
// it to name its push (notify.Live). Counts only.
type livePasses struct {
	mu   sync.Mutex
	read notify.Live
}

func (live *livePasses) add(page readmodel.Notifications) {
	live.mu.Lock()
	defer live.mu.Unlock()
	live.read.Shown += int64(len(page.Messages))
	live.read.Left = live.read.Left.Plus(page.Left)
	live.read.Uncounted = live.read.Uncounted || page.CountFailed != nil
}

// countFailure names a failed count by its kind for the log, never by its
// text: the read ran out of time, or anything else.
func countFailure(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "timed_out"
	}
	return "failed"
}

func (live *livePasses) take() notify.Live {
	live.mu.Lock()
	defer live.mu.Unlock()
	read := live.read
	live.read = notify.Live{}
	return read
}

func (source *nativeWhatsAppConnector) caughtUp(ctx context.Context) <-chan struct{} {
	source.mu.RLock()
	accountIDs := make([]string, 0, len(source.captures))
	for accountID := range source.captures {
		accountIDs = append(accountIDs, accountID)
	}
	source.mu.RUnlock()
	return source.offline.wait(ctx, accountIDs)
}

// nativeRegisterSourcePush registers the notification relay's endpoint for
// this device with every linked account whose source takes web push
// (WhatsApp, Instagram, Messenger). The endpoint is a secret URL; it is never
// logged. An Instagram or Messenger account that has not connected yet is
// registered by its first connection (registerPushOnConnect).
func (runtime *Runtime) nativeRegisterSourcePush(request registerSourcePushRequest) (registerSourcePushResponse, error) {
	if request.Network != runtime.network || request.ConnectionID != runtime.connectionID ||
		request.Generation != runtime.generation || runtime.readsClosed.Load() {
		return registerSourcePushResponse{}, errors.New("stale or foreign local connector handle")
	}
	endpoint := request.Endpoint
	runtime.sourcePush.endpoint.Store(&endpoint)
	var response registerSourcePushResponse
	failures := 0
	for _, login := range runtime.bridge.GetAllCachedUserLogins() {
		outcome, err := runtime.registerOne(login, endpoint)
		switch {
		case err != nil:
			failures++
		case outcome == pushRegistered:
			response.Registered++
		case outcome == pushUnsupported:
			response.Unsupported++
		case outcome == pushLoggedOut:
			response.LoggedOut++
		}
	}
	if failures > 0 {
		return registerSourcePushResponse{}, fmt.Errorf("source push registration failed for %d accounts", failures)
	}
	return response, nil
}

func (runtime *Runtime) registerOne(login *bridgev2.UserLogin, endpoint string) (pushOutcome, error) {
	ctx, cancel := context.WithTimeout(runtime.sourcePush.ctx, sourcePushTimeout)
	defer cancel()
	return runtime.registerLoginPush(ctx, login, endpoint)
}
