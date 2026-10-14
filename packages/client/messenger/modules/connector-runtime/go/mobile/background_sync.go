package mobile

import (
	"context"
	"encoding/json"
	"time"

	"telephone.computer/connector-runtime/readmodel"
	devicesync "telephone.computer/connector-runtime/sync"
)

// Background sync (plan064 M4b): the native host runs the sync service from
// a background job after a push or live notification pass, or when the app
// goes to the background with work left. A run drains the queue within
// backgroundSyncBudgetMs (BACKGROUND_SYNC_BUDGET_MS), then the host stops the
// service it started, which gives back its upload locks.

// backgroundSync is one drain's outcome for the host's log: content-free.
type backgroundSync struct {
	// Idle: nothing more was due within the budget.
	Idle   bool   `json:"idle"`
	State  string `json:"state"`
	Queued int64  `json:"queued"`
}

func (runtime *Runtime) currentSync() *devicesync.Service {
	runtime.syncMu.Lock()
	defer runtime.syncMu.Unlock()
	return runtime.syncService
}

// SyncRunning reports whether the sync service runs on this connection.
func (runtime *Runtime) SyncRunning() bool {
	return runtime.currentSync() != nil
}

// SyncPending reports whether the running sync service has work due within
// the background budget; false when it is not running.
func (runtime *Runtime) SyncPending() (bool, error) {
	service := runtime.currentSync()
	if service == nil {
		return false, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	return service.Pending(ctx, time.Now().Add(backgroundSyncBudgetMs*time.Millisecond))
}

// DrainSync waits until the running sync service has nothing due within the
// background budget, the budget ends, or StopDrain is called, and reports
// the outcome in JSON. Without a running service it returns at once.
func (runtime *Runtime) DrainSync() (string, error) {
	result := backgroundSync{Idle: true, State: "stopped"}
	if service := runtime.currentSync(); service != nil {
		stopped, unsubscribe := runtime.drainStops.subscribe()
		defer unsubscribe()
		ctx, cancel := context.WithTimeout(context.Background(), backgroundSyncBudgetMs*time.Millisecond)
		defer cancel()
		go func() {
			select {
			case <-stopped:
				cancel()
			case <-ctx.Done():
			}
		}()
		idle, err := service.Drain(ctx, time.Now().Add(backgroundSyncBudgetMs*time.Millisecond))
		if err != nil {
			return "", err
		}
		statusCtx, statusCancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
		defer statusCancel()
		status, err := service.Status(statusCtx)
		if err != nil {
			return "", err
		}
		result = backgroundSync{Idle: idle, State: status.State, Queued: status.Queued}
	}
	encoded, err := json.Marshal(result)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// StopDrain ends every DrainSync in progress: the system is stopping the
// background job.
func (runtime *Runtime) StopDrain() {
	runtime.drainStops.signal()
}
