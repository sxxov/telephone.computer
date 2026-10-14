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

	"telephone.computer/connector-runtime/notify"
	"telephone.computer/connector-runtime/readmodel"
)

// maxPushWait bounds one push pass. The native host runs a pass inside
// Android's short foreground service (about three minutes) or an expedited
// job (at least one minute guaranteed), so a pass ends well inside either.
const maxPushWait = 50 * time.Second

var pushCursor = regexp.MustCompile(`^(0|[1-9][0-9]{0,18})$`)

// TakePushNotifications runs one push notification pass (plan064 M0) after a
// push woke the app: it lets the source deliver what it queued while the
// device was away, waiting at most timeoutMs, then returns the newest unread
// incoming messages observed after `after` as one notify.Batch in JSON. An
// empty `after` starts at the newest message observed before this runtime
// opened. The native host posts the batch as OS notifications and keeps its
// cursor for the next pass. Content goes nowhere else and is never logged.
func (runtime *Runtime) TakePushNotifications(after string, timeoutMs int) (string, error) {
	cursor := runtime.openedSequence
	if after != "" {
		if !pushCursor.MatchString(after) {
			return "", errNativeRequest
		}
		parsed, err := strconv.ParseInt(after, 10, 64)
		if err != nil {
			return "", errNativeRequest
		}
		cursor = parsed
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
	caughtUp := notify.Settle(ctx, notify.SystemClock, notify.Quiet, runtime.wakeSource(ctx), changed)
	readCtx, readCancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer readCancel()
	page, err := readmodel.ReadNotifications(readCtx, runtime.readers, readmodel.NotificationQuery{
		Network: runtime.network, After: cursor, Limit: notify.MaxMessages,
	})
	if err != nil {
		return "", readFailure(err)
	}
	encoded, err := json.Marshal(notify.Build(runtime.network, page, caughtUp))
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// NotificationCursor is the newest local sequence now. The native host keeps
// it as the cursor when the app registers for push, so the first pass shows
// only messages that arrive after registration.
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
	return strconv.FormatInt(newest, 10), nil
}

// sourceCaughtUp closes once every linked WhatsApp account has finished its
// offline sync since it last connected. Other sources report no such point,
// so their passes wait only for the store to go quiet.
func (runtime *Runtime) sourceCaughtUp(ctx context.Context) <-chan struct{} {
	if runtime.whatsAppSource == nil {
		done := make(chan struct{})
		close(done)
		return done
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
// has then handed over everything it queued for this device.
type sourceOffline struct {
	mu      sync.Mutex
	synced  map[string]bool
	changed chan struct{}
}

func (offline *sourceOffline) set(accountID string, synced bool) {
	offline.mu.Lock()
	defer offline.mu.Unlock()
	if offline.synced == nil {
		offline.synced = make(map[string]bool)
	}
	offline.synced[accountID] = synced
	if offline.changed != nil {
		close(offline.changed)
	}
	offline.changed = make(chan struct{})
}

// wait closes its channel once every account has synced; it gives up when
// ctx ends.
func (offline *sourceOffline) wait(ctx context.Context, accountIDs []string) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		for {
			offline.mu.Lock()
			all := true
			for _, accountID := range accountIDs {
				all = all && offline.synced[accountID]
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
// (WhatsApp). The endpoint is a secret URL; it is never logged.
func (runtime *Runtime) nativeRegisterSourcePush(request registerSourcePushRequest) (registerSourcePushResponse, error) {
	if request.Network != runtime.network || request.ConnectionID != runtime.connectionID ||
		request.Generation != runtime.generation || runtime.readsClosed.Load() {
		return registerSourcePushResponse{}, errors.New("stale or foreign local connector handle")
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	var response registerSourcePushResponse
	failures := 0
	for _, login := range runtime.bridge.GetAllCachedUserLogins() {
		pushable, ok := login.Client.(bridgev2.PushableNetworkAPI)
		if !ok || pushable.GetPushConfigs() == nil || pushable.GetPushConfigs().Web == nil {
			response.Unsupported++
			continue
		}
		// The source's error may echo the request, so only the count leaves.
		if err := pushable.RegisterPushNotifications(ctx, bridgev2.PushTypeWeb, request.Endpoint); err != nil {
			failures++
			continue
		}
		response.Registered++
	}
	if failures > 0 {
		return registerSourcePushResponse{}, fmt.Errorf("source push registration failed for %d accounts", failures)
	}
	return response, nil
}
