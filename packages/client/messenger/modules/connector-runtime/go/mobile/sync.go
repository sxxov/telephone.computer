package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"time"

	"telephone.computer/connector-runtime/readmodel"
	devicesync "telephone.computer/connector-runtime/sync"
)

// The sync service on this connection (M3, target §10). Native code starts
// it: in the foreground app and from background entry points, which run
// without React Native. It reads the API session from the platform keychain
// and passes it here; Go keeps it in memory only.

// syncConfig is what native code passes to StartSync.
type syncConfig struct {
	Origin     string `json:"origin"`
	AppVersion string `json:"appVersion"`
	Timezone   string `json:"timezone"`
	// Session is the keychain record of the API session cookies, as the app
	// stores it: {name: {value, expiresAt}}.
	Session string `json:"session"`
	// Installation is this phone's installation id, which native code reads
	// from the keychain like the session; empty when the app made none yet.
	// Model is the phone's model on Android, empty on iOS.
	Installation string `json:"installation"`
	Model        string `json:"model"`
}

// installationMax is MAX_OPAQUE_ID_LENGTH: a longer id is not one the API takes.
const installationMax = 256

type storedCookie struct {
	Value     string `json:"value"`
	ExpiresAt *int64 `json:"expiresAt"`
}

// sessionCookieHeader is the Cookie header of a record's unexpired cookies.
func sessionCookieHeader(record string, now time.Time) (string, error) {
	var cookies map[string]storedCookie
	if err := json.Unmarshal([]byte(record), &cookies); err != nil {
		return "", errors.New("unreadable session record")
	}
	names := make([]string, 0, len(cookies))
	for name, cookie := range cookies {
		if cookie.ExpiresAt == nil || *cookie.ExpiresAt > now.UnixMilli() {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	parts := make([]string, len(names))
	for index, name := range names {
		if strings.ContainsAny(name+cookies[name].Value, ";\r\n") {
			return "", errors.New("malformed session cookie")
		}
		parts[index] = name + "=" + cookies[name].Value
	}
	return strings.Join(parts, "; "), nil
}

// StartSync starts the sync service, or restarts it with a new
// configuration; starting it again unchanged leaves it running.
func (runtime *Runtime) StartSync(config string) error {
	var parsed syncConfig
	if err := json.Unmarshal([]byte(config), &parsed); err != nil {
		return errors.New("unreadable sync configuration")
	}
	cookie, err := sessionCookieHeader(parsed.Session, time.Now())
	if err != nil {
		return err
	}
	location, err := time.LoadLocation(parsed.Timezone)
	if err != nil {
		return fmt.Errorf("unknown device timezone: %w", err)
	}
	runtime.syncStart.Lock()
	defer runtime.syncStart.Unlock()
	runtime.mu.Lock()
	closed := runtime.closed
	runtime.mu.Unlock()
	if closed {
		return errors.New("stale local connector handle")
	}
	runtime.syncMu.Lock()
	running := runtime.syncService
	unchanged := running != nil && runtime.syncConfig == config
	runtime.syncMu.Unlock()
	if unchanged {
		// The app starts the service again at a sign-in and at a link: run the
		// setup checklist again, with nothing else asked of the service.
		running.Reconcile()
		return nil
	}
	if len(parsed.Installation) > installationMax {
		parsed.Installation = ""
	}
	runtime.stopSync()
	service, err := devicesync.Start(devicesync.Config{
		Network: runtime.network, ConnectionID: runtime.connectionID, Generation: runtime.generation,
		Origin: parsed.Origin, AppVersion: parsed.AppVersion, Session: cookie, Location: location,
		Writer: runtime.db, Readers: runtime.readers, Limits: devicesync.Limits{
			FrameBytes: maxFrameBytes, FrameEvents: maxFrameEvents, ContextCallBytes: maxContextCallBytes,
			ContextResultBytes: maxContextResultBytes, ContextCallMS: maxContextCallMs,
			HistoryRunWindows: maxHistoryRunWindows, ChatRegistration: chatRegistrationMax,
			SourceStatusMessages:      maxSourceStatusMessages,
			SuggestContext:            suggestContextMessages,
			SetupSummaryMinIntervalMS: setupSummaryMinIntervalMs,
		},
		Context:  runtime.syncContext,
		Media:    runtime.syncMedia,
		Profiles: runtime.syncProfiles,
		Log:      devicesync.JSONLog(os.Stderr),
		OnStatus: func() { runtime.emitEvent("onSyncStatusChange", "") },
		// The setup checklist (setup.go).
		Installation: parsed.Installation, DeviceModel: parsed.Model,
		Linked: runtime.syncLinked, SourceHistory: runtime.sourceHistory(),
		OnSetup: runtime.emitSetupChange,
	})
	if err != nil {
		return err
	}
	runtime.syncMu.Lock()
	runtime.syncService, runtime.syncConfig = service, config
	runtime.syncMu.Unlock()
	return nil
}

// StopSync stops the sync service and gives back its upload locks.
func (runtime *Runtime) StopSync() {
	runtime.syncStart.Lock()
	defer runtime.syncStart.Unlock()
	runtime.stopSync()
}

func (runtime *Runtime) stopSync() {
	runtime.syncMu.Lock()
	service := runtime.syncService
	runtime.syncService, runtime.syncConfig = nil, ""
	runtime.syncMu.Unlock()
	if service != nil {
		service.Stop()
	}
}

// sourceHistory is the reader of the source's history tables, or nil for a
// connection whose source keeps none (Messenger, Instagram); the scripted source
// of end-to-end builds reports the history it has sent.
func (runtime *Runtime) sourceHistory() func(context.Context) (devicesync.SourceHistory, error) {
	if runtime.whatsAppSource == nil {
		return runtime.scriptedHistory()
	}
	return runtime.syncSourceHistory
}

func (runtime *Runtime) notifySync(chatKey string) {
	runtime.syncMu.Lock()
	service := runtime.syncService
	runtime.syncMu.Unlock()
	if service != nil && chatKey != "" {
		service.Notify(chatKey)
	}
}

// syncContext answers a worker's context call from the local database.
func (runtime *Runtime) syncContext(_ context.Context, accountID string, query []byte) ([]byte, error) {
	result, err := runtime.ReadLocalContext(runtime.connectionID, runtime.generation, accountID, string(query))
	return []byte(result), err
}

// syncProfiles names a window's senders, a native page of refs at a time,
// by their primary name (C122): the name the user saved, else a business's
// name, else the name the person set, else their number; never a
// placeholder or "~". A sender with
// none is left out, and the worker treats them as unnamed. Names come from
// the source's profiles only, never from messages.
func (runtime *Runtime) syncProfiles(ctx context.Context, senders []string) (map[string]string, error) {
	names := map[string]string{}
	for start := 0; start < len(senders); start += nativeProfileRefsMax {
		profiles, err := readmodel.GetProfiles(ctx, runtime.readers, runtime.network,
			senders[start:min(start+nativeProfileRefsMax, len(senders))])
		if err != nil {
			return nil, err
		}
		for _, profile := range profiles {
			if name := profile.PrimaryName(); name != "" {
				names[profile.UserID] = name
			}
		}
	}
	return names, nil
}

func syncStatusResponse(status devicesync.Status) syncStatus {
	response := syncStatus{
		State: status.State, Queued: status.Queued, HistoryRuns: status.HistoryRuns, Failed: status.Failed,
		Synced: status.Synced, LocksHeld: int64(status.LocksHeld), WaitingForLock: int64(status.WaitingForLock),
		Working: status.Working, NotEntitled: status.NotEntitled, QuotaExhausted: status.QuotaExhausted,
		HistoryPaused: status.HistoryPaused,
	}
	if !status.LastSyncedAt.IsZero() {
		at := status.LastSyncedAt.UTC().Format(time.RFC3339Nano)
		response.LastSyncedAt = &at
	}
	if status.LastError != "" {
		response.LastError = &status.LastError
	}
	return response
}

// syncStatusAfter runs act on the connection's sync service, then reads its
// status; a connection whose service is not running reads as stopped.
func (runtime *Runtime) syncStatusAfter(network, connectionID, generation string,
	act func(*devicesync.Service) error) (syncStatus, error) {
	if network != runtime.network || connectionID != runtime.connectionID ||
		generation != runtime.generation || runtime.readsClosed.Load() {
		return syncStatus{}, errors.New("stale or foreign local connector handle")
	}
	runtime.syncMu.Lock()
	service := runtime.syncService
	runtime.syncMu.Unlock()
	if service == nil {
		return syncStatus{State: "stopped"}, nil
	}
	if err := act(service); err != nil {
		return syncStatus{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	status, err := service.Status(ctx)
	if err != nil {
		return syncStatus{}, err
	}
	return syncStatusResponse(status), nil
}

func (runtime *Runtime) nativeReadSyncStatus(request readSyncStatusRequest) (syncStatus, error) {
	return runtime.syncStatusAfter(request.Network, request.ConnectionID, request.Generation,
		func(*devicesync.Service) error { return nil })
}

// nativeResumeSync passes on the app's hint that a selection change on this
// phone settled: a service halted on an unregistered device runs again
// (M2f), and chats parked as unfunded are asked again at once (M3c).
func (runtime *Runtime) nativeResumeSync(request resumeSyncRequest) (syncStatus, error) {
	return runtime.syncStatusAfter(request.Network, request.ConnectionID, request.Generation,
		(*devicesync.Service).Resume)
}

// nativeReadImportCoverage sums the connection's history runs (M10). It reads
// the durable queue, so it answers the same whether or not the service runs.
func (runtime *Runtime) nativeReadImportCoverage(request readImportCoverageRequest) (readImportCoverageResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readImportCoverageResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	coverage, err := devicesync.ReadCoverage(ctx, readers)
	if err != nil {
		return readImportCoverageResponse{}, err
	}
	return readImportCoverageResponse{
		Discovered: coverage.Discovered, Fetched: coverage.Fetched, Processed: coverage.Processed,
		Failed: coverage.Failed, Unavailable: coverage.Unavailable,
	}, nil
}

// nativeReadChatCoverage reads one page of the chats' history coverage after
// the cursor (FT-10): a Space adds up its own chats' share. Like the sum, it
// reads the durable queue, so it answers with the service running or stopped.
func (runtime *Runtime) nativeReadChatCoverage(request readChatCoverageRequest) (readChatCoverageResponse, error) {
	readers, err := runtime.readerFor(request.Network, request.ConnectionID, request.Generation)
	if err != nil {
		return readChatCoverageResponse{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), readmodel.ReadTimeout)
	defer cancel()
	after := ""
	if request.Cursor != nil {
		after = *request.Cursor
	}
	page, err := devicesync.ReadChatCoverage(ctx, readers, after, int(request.Limit))
	if err != nil {
		return readChatCoverageResponse{}, err
	}
	response := readChatCoverageResponse{Chats: make([]readChatCoverageResponseChats, 0, len(page.Chats))}
	for _, chat := range page.Chats {
		response.Chats = append(response.Chats, readChatCoverageResponseChats{
			ChatKey: chat.ChatKey, Discovered: chat.Discovered, Fetched: chat.Fetched, Processed: chat.Processed,
			Failed: chat.Failed, Unavailable: chat.Unavailable,
		})
	}
	if page.Next != "" {
		response.NextCursor = &page.Next
	}
	return response, nil
}
