package mobile

import (
	"context"
	"errors"
	"time"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/readmodel"
	devicesync "telephone.computer/connector-runtime/sync"
)

// The setup checklist as the app reads and reports it (C131, target §10). The
// sync service keeps it (sync/setup.go); this file is the bridge's two calls,
// the hint that it changed, and the two things the service asks the connector:
// whether an account is linked, and what WhatsApp's history tables hold.

// setupHandle refuses a call that names a connection other than this one.
func (runtime *Runtime) setupHandle(network, connectionID, generation string) error {
	if network != runtime.network || connectionID != runtime.connectionID ||
		generation != runtime.generation || runtime.readsClosed.Load() {
		return errors.New("stale or foreign local connector handle")
	}
	return nil
}

// setupNotStarted is the time a connection without a running sync service is
// counted from: the first time the app asked about its setup.
func (runtime *Runtime) setupNotStarted() time.Time {
	now := time.Now()
	runtime.setupSince.CompareAndSwap(0, now.UnixMilli())
	return time.UnixMilli(runtime.setupSince.Load())
}

func setupStatusResponse(facts []devicesync.Fact) setupStatus {
	response := setupStatus{Facts: make([]setupFact, len(facts))}
	for index, fact := range facts {
		counts := make([]setupCount, len(fact.Counts))
		for at, count := range fact.Counts {
			counts[at] = setupCount{Name: count.Name, Value: count.Value}
		}
		var code *string
		if fact.Code != "" {
			value := fact.Code
			code = &value
		}
		response.Facts[index] = setupFact{
			Fact: string(fact.ID), State: string(fact.State), Code: code,
			Since: fact.Since.UTC().Format(time.RFC3339Nano), BudgetMs: fact.Budget.Milliseconds(),
			Stuck: fact.Stuck, Counts: counts,
		}
	}
	return response
}

// readSetup reads the checklist as the app sees it now.
func (runtime *Runtime) readSetup() (setupStatus, error) {
	runtime.syncMu.Lock()
	running := runtime.syncService != nil
	runtime.syncMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	facts, err := devicesync.ReadSetup(ctx, runtime.readers, time.Now(), running, runtime.setupNotStarted())
	if err != nil {
		return setupStatus{}, err
	}
	return setupStatusResponse(facts), nil
}

func (runtime *Runtime) nativeReadSetupStatus(request readSetupStatusRequest) (setupStatus, error) {
	if err := runtime.setupHandle(request.Network, request.ConnectionID, request.Generation); err != nil {
		return setupStatus{}, err
	}
	return runtime.readSetup()
}

// nativeReportSetupFact stores the app's report of a fact it owns. A running
// service takes it and runs the checklist again; without one the report is
// kept in the database for the next start, and the app is told as usual.
func (runtime *Runtime) nativeReportSetupFact(request reportSetupFactRequest) (setupStatus, error) {
	if err := runtime.setupHandle(request.Network, request.ConnectionID, request.Generation); err != nil {
		return setupStatus{}, err
	}
	report := devicesync.Report{Fact: devicesync.FactID(request.Fact), State: devicesync.FactState(request.State),
		Counts: make([]devicesync.Count, len(request.Counts))}
	if request.Code != nil {
		report.Code = *request.Code
	}
	for index, count := range request.Counts {
		report.Counts[index] = devicesync.Count{Name: count.Name, Value: count.Value}
	}
	runtime.syncMu.Lock()
	service := runtime.syncService
	runtime.syncMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	if service != nil {
		if err := service.ReportFact(ctx, report); err != nil {
			return setupStatus{}, err
		}
	} else {
		changed, err := devicesync.ReportFact(ctx, runtime.db, time.Now(), report)
		if err != nil {
			return setupStatus{}, err
		}
		if changed {
			runtime.emitSetupChange([]devicesync.FactID{report.Fact})
		}
	}
	return runtime.readSetup()
}

// emitSetupChange tells the app which facts of the checklist changed, one
// coalesced hint per fact.
func (runtime *Runtime) emitSetupChange(facts []devicesync.FactID) {
	for _, fact := range facts {
		runtime.emitEvent("onSetupStatusChange", string(fact))
	}
}

// sourceChanged is the WhatsApp source's hint that an account heard from the
// source: a message, a history sync notification. Besides the read model it
// may have moved the history, so the checklist runs again.
func (runtime *Runtime) sourceChanged() {
	runtime.signalLocalChange()
	runtime.syncMu.Lock()
	service := runtime.syncService
	runtime.syncMu.Unlock()
	if service != nil {
		service.SourceChanged()
	}
}

// sourceReconnected is the source's own reconnect: WhatsApp's socket logged in
// again, or a Meta account's state turned connected. The app has no network
// observer, and a chat app reconnecting is the phone's connection coming back,
// so it is the checklist's "network back" hard trigger (C131): facts that
// failed and wait out a backoff run again at once, and one that is true costs
// no request. Ordinary source events stay change triggers (sourceChanged).
func (runtime *Runtime) sourceReconnected() {
	runtime.syncMu.Lock()
	service := runtime.syncService
	runtime.syncMu.Unlock()
	if service != nil {
		service.Reconcile()
	}
}

// syncLinked says whether a source account is linked on this connection.
func (runtime *Runtime) syncLinked(ctx context.Context) (bool, error) {
	var found bool
	err := runtime.readers.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM user_login WHERE bridge_id = ? AND user_mxid = ?)`,
		localmatrix.BridgeID(runtime.network), string(localmatrix.OwnerID)).Scan(&found)
	return found, err
}

// syncSourceHistory reads what the WhatsApp connector's own history tables
// hold: the history sync notifications still queued, the conversations
// received, and those not yet made into chats. The connector writes them as
// the phone's history arrives and as it creates the chats. The chunk guard
// (history_guard.go) adds the furthest progress WhatsApp reported and the
// chunks given up, from the bridge's key-value table.
func (runtime *Runtime) syncSourceHistory(ctx context.Context) (devicesync.SourceHistory, error) {
	var history devicesync.SourceHistory
	err := runtime.readers.QueryRowContext(ctx, `SELECT
		(SELECT count(*) FROM whatsapp_history_sync_notification),
		(SELECT count(*) FROM whatsapp_history_sync_conversation),
		(SELECT count(*) FROM whatsapp_history_sync_conversation WHERE synced_login_ts IS NULL),
		(SELECT COALESCE(MAX(CAST(value AS INTEGER)), 0) FROM kv_store WHERE bridge_id = ?1 AND key LIKE 'telephone.history_progress.%'),
		(SELECT COALESCE(SUM(CAST(value AS INTEGER)), 0) FROM kv_store WHERE bridge_id = ?1 AND key LIKE 'telephone.history_unavailable.%')`,
		localmatrix.BridgeID(runtime.network)).
		Scan(&history.Queued, &history.Received, &history.Unbridged, &history.Progress, &history.Unavailable)
	return history, err
}
