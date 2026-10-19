package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/id"
	"telephone.computer/connector-runtime/localmatrix"
)

type whatsappLineageConnector struct {
	bridgev2.NetworkConnector
	makeProcess func(*bridgev2.User) *whatsappLineageLoginProcess
}

func (connector *whatsappLineageConnector) CreateLogin(
	_ context.Context,
	user *bridgev2.User,
	_ string,
) (bridgev2.LoginProcess, error) {
	return connector.makeProcess(user), nil
}

type whatsappLineageLoginProcess struct {
	user       *bridgev2.User
	wait       func(context.Context) (*bridgev2.LoginStep, error)
	cancel     func()
	cancelOnce sync.Once
}

func (process *whatsappLineageLoginProcess) Start(context.Context) (*bridgev2.LoginStep, error) {
	return &bridgev2.LoginStep{
		Type:   bridgev2.LoginStepTypeUserInput,
		StepID: wa.LoginStepIDPhoneNumber,
		UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{{
			ID: "phone_number", Type: bridgev2.LoginInputFieldTypePhoneNumber,
		}}},
	}, nil
}

func (process *whatsappLineageLoginProcess) SubmitUserInput(
	context.Context,
	map[string]string,
) (*bridgev2.LoginStep, error) {
	return &bridgev2.LoginStep{
		Type:   bridgev2.LoginStepTypeDisplayAndWait,
		StepID: wa.LoginStepIDCode,
		DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{
			Type: bridgev2.LoginDisplayTypeCode,
			Data: "ABCD-EFGH",
		},
	}, nil
}

func (process *whatsappLineageLoginProcess) Wait(ctx context.Context) (*bridgev2.LoginStep, error) {
	return process.wait(ctx)
}

func (process *whatsappLineageLoginProcess) Cancel() {
	process.cancelOnce.Do(process.cancel)
}

type whatsappLineageClient struct {
	bridgev2.NetworkAPI
	connected chan struct{}
}

func (client *whatsappLineageClient) Connect(context.Context) {
	if client.connected != nil {
		select {
		case client.connected <- struct{}{}:
		default:
		}
	}
}

func (*whatsappLineageClient) Disconnect() {}

func openWhatsAppLineageRuntime(t *testing.T, makeProcess func(*bridgev2.User) *whatsappLineageLoginProcess) *Runtime {
	t.Helper()
	path := filepath.Join(t.TempDir(), "whatsapp.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	runtime, err := openSource("whatsapp", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := runtime.Close(); err != nil {
			t.Errorf("close WhatsApp runtime: %v", err)
		}
	})
	awaitBridgePostStart(t, runtime)
	original := runtime.bridge.Network
	runtime.bridge.Network = &whatsappLineageConnector{
		NetworkConnector: original,
		makeProcess:      makeProcess,
	}
	return runtime
}

func startWhatsAppLineagePhoneFlow(t *testing.T, runtime *Runtime) loginStatus {
	t.Helper()
	started, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatal(err)
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(started), &status); err != nil || status.Status != "starting" {
		t.Fatalf("start status = %+v, %v", status, err)
	}
	step, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(step), &status); err != nil || status.Status != "phone_number_required" {
		t.Fatalf("phone input status = %+v, %v", status, err)
	}
	return status
}

func cancelWhatsAppAttempt(t *testing.T, runtime *Runtime, attemptID string) {
	t.Helper()
	if err := runtime.CancelWhatsAppPhoneLogin(runtime.connectionID, runtime.generation, attemptID); err != nil {
		t.Errorf("cancel attempt: %v", err)
	}
}

func TestWhatsAppAttemptRemainsOccupiedUntilCancelCleanupCompletes(t *testing.T) {
	cleanupEntered := make(chan struct{})
	releaseCleanup := make(chan struct{})
	var calls int
	var callsMu sync.Mutex
	runtime := openWhatsAppLineageRuntime(t, func(_ *bridgev2.User) *whatsappLineageLoginProcess {
		callsMu.Lock()
		calls++
		call := calls
		callsMu.Unlock()
		return &whatsappLineageLoginProcess{
			wait: func(ctx context.Context) (*bridgev2.LoginStep, error) {
				<-ctx.Done()
				return nil, ctx.Err()
			},
			cancel: func() {
				if call == 1 {
					close(cleanupEntered)
					<-releaseCleanup
				}
			},
		}
	})
	var releaseOnce sync.Once
	t.Cleanup(func() { releaseOnce.Do(func() { close(releaseCleanup) }) })
	status := startWhatsAppLineagePhoneFlow(t, runtime)

	cancelDone := make(chan struct{})
	go func() {
		cancelWhatsAppAttempt(t, runtime, status.AttemptID)
		close(cancelDone)
	}()
	<-cleanupEntered

	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, status.AttemptID, "+60123456789"); err == nil {
		t.Fatal("cancelled attempt accepted phone input")
	}
	if _, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID); err == nil {
		t.Fatal("cancelled attempt delivered a later status")
	}
	startedEarly, retryErr := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if retryErr == nil {
		var retry loginStatus
		if decodeErr := json.Unmarshal([]byte(startedEarly), &retry); decodeErr == nil {
			cancelWhatsAppAttempt(t, runtime, retry.AttemptID)
		}
	}

	releaseOnce.Do(func() { close(releaseCleanup) })
	select {
	case <-cancelDone:
	case <-time.After(3 * time.Second):
		t.Fatal("cancellation did not wait for process cleanup")
	}
	if retryErr == nil {
		t.Fatal("new attempt started before old process cleanup completed")
	}
	started, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatalf("empty store did not allow retry after cleanup: %v", err)
	}
	var retry loginStatus
	if err := json.Unmarshal([]byte(started), &retry); err != nil || retry.Status != "starting" {
		t.Fatalf("retry status = %+v, %v", retry, err)
	}
	cancelWhatsAppAttempt(t, runtime, retry.AttemptID)
}

func TestWhatsAppCancelledCompleteCannotCaptureLineageOrPublishLinkedStatus(t *testing.T) {
	// The loader hands over the attempt context the runtime passed to Wait, so
	// the test can see the cancellation land before it lets the login complete.
	loadLoginEntered := make(chan context.Context, 1)
	releaseLoginLoad := make(chan struct{})
	var releaseLoadOnce sync.Once
	connected := make(chan struct{}, 1)
	runtime := openWhatsAppLineageRuntime(t, func(user *bridgev2.User) *whatsappLineageLoginProcess {
		return &whatsappLineageLoginProcess{
			wait: func(ctx context.Context) (*bridgev2.LoginStep, error) {
				login, err := user.NewLogin(ctx, &database.UserLogin{
					ID:         networkid.UserLoginID("late-account"),
					RemoteName: "Late login fixture",
				}, &bridgev2.NewLoginParams{LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
					loadLoginEntered <- ctx
					<-releaseLoginLoad
					login.Client = &whatsappLineageClient{connected: connected}
					return nil
				}})
				if err != nil {
					return nil, err
				}
				login.Client.Connect(user.Bridge.BackgroundCtx)
				return &bridgev2.LoginStep{
					Type:   bridgev2.LoginStepTypeComplete,
					StepID: "fi.mau.whatsapp.login.complete",
					CompleteParams: &bridgev2.LoginCompleteParams{
						UserLoginID: login.ID,
						UserLogin:   login,
					},
				}, nil
			},
			cancel: func() {},
		}
	})
	t.Cleanup(func() { releaseLoadOnce.Do(func() { close(releaseLoginLoad) }) })
	status := startWhatsAppLineagePhoneFlow(t, runtime)
	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, status.AttemptID, "+60123456789"); err != nil {
		t.Fatal(err)
	}
	stepJSON, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	var pairing loginStatus
	if err := json.Unmarshal([]byte(stepJSON), &pairing); err != nil || pairing.Status != "pairing_code_ready" {
		t.Fatalf("pairing status = %+v, %v", pairing, err)
	}
	var attemptCtx context.Context
	select {
	case attemptCtx = <-loadLoginEntered:
	case <-time.After(3 * time.Second):
		t.Fatal("pinned public NewLogin fixture did not reach its loader")
	}

	cancelDone := make(chan struct{})
	go func() {
		cancelWhatsAppAttempt(t, runtime, status.AttemptID)
		close(cancelDone)
	}()
	// Cancel cancels the attempt context under the runtime mutex. Waiting for it
	// here orders the cancellation before the loader returns, so the completion
	// below is a cancelled one, not a race between the two.
	select {
	case <-attemptCtx.Done():
	case <-time.After(3 * time.Second):
		t.Fatal("cancellation did not reach the in-flight attempt")
	}
	startedEarly, retryErr := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if retryErr == nil {
		var retry loginStatus
		if decodeErr := json.Unmarshal([]byte(startedEarly), &retry); decodeErr == nil {
			cancelWhatsAppAttempt(t, runtime, retry.AttemptID)
		}
	}
	releaseLoadOnce.Do(func() { close(releaseLoginLoad) })
	select {
	case <-cancelDone:
	case <-time.After(3 * time.Second):
		t.Fatal("cancellation did not wait for late login persistence")
	}
	if retryErr == nil {
		t.Fatal("new attempt started while the old public NewLogin was in flight")
	}
	select {
	case <-connected:
	case <-time.After(3 * time.Second):
		t.Fatal("late pinned login did not connect under the bridge background context")
	}
	logins, err := runtime.bridge.DB.UserLogin.GetAllForUser(context.Background(), localmatrix.OwnerID)
	if err != nil || len(logins) != 1 || logins[0].ID != networkid.UserLoginID("late-account") {
		t.Fatalf("late login persistence = %+v, %v", logins, err)
	}
	var markers int
	if err := runtime.db.QueryRow(`SELECT COUNT(*) FROM local_account_lineage WHERE network='whatsapp' AND account_id='late-account'`).Scan(&markers); err != nil || markers != 0 {
		t.Fatalf("cancelled completion created lineage markers: count=%d, err=%v", markers, err)
	}
	if _, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID); err == nil {
		t.Fatal("cancelled attempt published a stale terminal status")
	}
	if _, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation); err == nil {
		t.Fatal("persisted source login did not block a new first-pair flow")
	}
}

func TestWhatsAppFailedTerminalStatusWaitsForProcessCleanup(t *testing.T) {
	cleanupEntered := make(chan struct{})
	releaseCleanup := make(chan struct{})
	allowFailure := make(chan struct{})
	var releaseFailureOnce sync.Once
	var calls int
	var callsMu sync.Mutex
	runtime := openWhatsAppLineageRuntime(t, func(_ *bridgev2.User) *whatsappLineageLoginProcess {
		callsMu.Lock()
		calls++
		call := calls
		callsMu.Unlock()
		return &whatsappLineageLoginProcess{
			wait: func(context.Context) (*bridgev2.LoginStep, error) {
				<-allowFailure
				return nil, errors.New("offline fake login failure")
			},
			cancel: func() {
				if call == 1 {
					close(cleanupEntered)
					<-releaseCleanup
				}
			},
		}
	})
	var releaseOnce sync.Once
	t.Cleanup(func() { releaseOnce.Do(func() { close(releaseCleanup) }) })
	t.Cleanup(func() { releaseFailureOnce.Do(func() { close(allowFailure) }) })
	status := startWhatsAppLineagePhoneFlow(t, runtime)
	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, status.AttemptID, "+60123456789"); err != nil {
		t.Fatal(err)
	}
	pairingJSON, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	var pairing loginStatus
	if err := json.Unmarshal([]byte(pairingJSON), &pairing); err != nil || pairing.Status != "pairing_code_ready" {
		t.Fatalf("pairing status = %+v, %v", pairing, err)
	}
	releaseFailureOnce.Do(func() { close(allowFailure) })
	select {
	case <-cleanupEntered:
	case <-time.After(3 * time.Second):
		t.Fatal("terminal process cleanup did not begin")
	}

	terminal := make(chan loginStatus, 1)
	terminalError := make(chan error, 1)
	go func() {
		step, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
		if err != nil {
			terminalError <- err
			return
		}
		var result loginStatus
		if decodeErr := json.Unmarshal([]byte(step), &result); decodeErr != nil {
			terminalError <- decodeErr
			return
		}
		terminal <- result
	}()
	startedEarly, retryErr := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if retryErr == nil {
		var retry loginStatus
		if decodeErr := json.Unmarshal([]byte(startedEarly), &retry); decodeErr == nil {
			cancelWhatsAppAttempt(t, runtime, retry.AttemptID)
		}
	}

	releaseOnce.Do(func() { close(releaseCleanup) })
	var terminalStatus *loginStatus
	var terminalStatusErr error
	select {
	case err := <-terminalError:
		terminalStatusErr = err
	case result := <-terminal:
		terminalStatus = &result
	case <-time.After(3 * time.Second):
		t.Fatal("terminal step did not return after process cleanup")
	}
	if retryErr == nil {
		t.Fatal("new attempt started before failed process cleanup completed")
	}
	if terminalStatusErr != nil {
		t.Fatal(terminalStatusErr)
	}
	if terminalStatus == nil || terminalStatus.Status != "failed" || terminalStatus.Code != "source_login_failed" {
		t.Fatalf("terminal status = %+v", terminalStatus)
	}
	started, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatalf("failed empty-store flow did not allow retry after cleanup: %v", err)
	}
	var retry loginStatus
	if err := json.Unmarshal([]byte(started), &retry); err != nil || retry.Status != "starting" {
		t.Fatalf("retry status = %+v, %v", retry, err)
	}
	cancelWhatsAppAttempt(t, runtime, retry.AttemptID)
}

func TestWhatsAppCloseWaitsForAttemptCleanupWithoutHoldingMutex(t *testing.T) {
	cleanupEntered := make(chan struct{})
	releaseCleanup := make(chan struct{})
	var releaseOnce sync.Once
	var calls int
	var callsMu sync.Mutex
	runtime := openWhatsAppLineageRuntime(t, func(_ *bridgev2.User) *whatsappLineageLoginProcess {
		callsMu.Lock()
		calls++
		call := calls
		callsMu.Unlock()
		return &whatsappLineageLoginProcess{
			wait: func(ctx context.Context) (*bridgev2.LoginStep, error) {
				<-ctx.Done()
				return nil, ctx.Err()
			},
			cancel: func() {
				if call == 1 {
					close(cleanupEntered)
					<-releaseCleanup
				}
			},
		}
	})
	t.Cleanup(func() { releaseOnce.Do(func() { close(releaseCleanup) }) })
	status := startWhatsAppLineagePhoneFlow(t, runtime)
	closeDone := make(chan error, 1)
	go func() { closeDone <- runtime.Close() }()
	select {
	case <-cleanupEntered:
	case <-time.After(3 * time.Second):
		t.Fatal("close did not enter process cleanup")
	}
	if _, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation); err == nil {
		t.Fatal("closed runtime accepted a new attempt during cleanup")
	}
	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, status.AttemptID, "+60123456789"); err == nil {
		t.Fatal("closed runtime accepted phone input")
	}
	releaseOnce.Do(func() { close(releaseCleanup) })
	select {
	case err := <-closeDone:
		if err != nil {
			t.Fatalf("close: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("close did not wait for cleanup")
	}
}

func TestWhatsAppMalformedCompleteIdentitiesFailWithoutLineage(t *testing.T) {
	tests := []struct {
		name string
		step func(*bridgev2.User) *bridgev2.LoginStep
	}{
		{
			name: "missing complete params",
			step: func(*bridgev2.User) *bridgev2.LoginStep {
				return &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete}
			},
		},
		{
			name: "missing embedded user login",
			step: func(*bridgev2.User) *bridgev2.LoginStep {
				return &bridgev2.LoginStep{
					Type: bridgev2.LoginStepTypeComplete,
					CompleteParams: &bridgev2.LoginCompleteParams{
						UserLoginID: networkid.UserLoginID("account-a"),
						UserLogin:   &bridgev2.UserLogin{},
					},
				}
			},
		},
		{
			name: "mismatched complete id",
			step: func(user *bridgev2.User) *bridgev2.LoginStep {
				login := validLineageUserLogin(user, "account-a")
				return completeLineageStep(login, networkid.UserLoginID("account-b"))
			},
		},
		{
			name: "foreign bridge",
			step: func(user *bridgev2.User) *bridgev2.LoginStep {
				login := validLineageUserLogin(user, "account-a")
				login.Bridge = &bridgev2.Bridge{}
				return completeLineageStep(login, login.ID)
			},
		},
		{
			name: "foreign owner",
			step: func(user *bridgev2.User) *bridgev2.LoginStep {
				login := validLineageUserLogin(user, "account-a")
				login.UserMXID = id.UserID("@foreign:telephone.computer.local")
				return completeLineageStep(login, login.ID)
			},
		},
		{
			name: "foreign source user owner",
			step: func(user *bridgev2.User) *bridgev2.LoginStep {
				login := validLineageUserLogin(user, "account-a")
				// A new user, not a copy: a copy would share (and rewrite) the
				// owner's embedded database row and copy its locks.
				login.User = &bridgev2.User{
					User: &database.User{
						BridgeID: user.BridgeID,
						MXID:     id.UserID("@foreign:telephone.computer.local"),
					},
					Bridge: user.Bridge,
				}
				return completeLineageStep(login, login.ID)
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			allowComplete := make(chan struct{})
			var releaseOnce sync.Once
			runtime := openWhatsAppLineageRuntime(t, func(user *bridgev2.User) *whatsappLineageLoginProcess {
				return &whatsappLineageLoginProcess{
					wait: func(context.Context) (*bridgev2.LoginStep, error) {
						<-allowComplete
						return tt.step(user), nil
					},
					cancel: func() {},
				}
			})
			t.Cleanup(func() { releaseOnce.Do(func() { close(allowComplete) }) })
			status := startWhatsAppLineagePhoneFlow(t, runtime)
			if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, status.AttemptID, "+60123456789"); err != nil {
				t.Fatal(err)
			}
			pairingJSON, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
			if err != nil {
				t.Fatal(err)
			}
			var pairing loginStatus
			if err := json.Unmarshal([]byte(pairingJSON), &pairing); err != nil || pairing.Status != "pairing_code_ready" {
				t.Fatalf("pairing status = %+v, %v", pairing, err)
			}
			releaseOnce.Do(func() { close(allowComplete) })
			terminalJSON, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
			if err != nil {
				t.Fatal(err)
			}
			var terminal loginStatus
			if err := json.Unmarshal([]byte(terminalJSON), &terminal); err != nil || terminal.Status != "failed" || terminal.Code != "source_login_failed" {
				t.Fatalf("terminal = %+v, %v", terminal, err)
			}
			var markerCount int
			if err := runtime.db.QueryRow(`SELECT COUNT(*) FROM local_account_lineage`).Scan(&markerCount); err != nil || markerCount != 0 {
				t.Fatalf("malformed completion created marker: count=%d, err=%v", markerCount, err)
			}
		})
	}
}

func validLineageUserLogin(user *bridgev2.User, accountID string) *bridgev2.UserLogin {
	return &bridgev2.UserLogin{
		UserLogin: &database.UserLogin{
			ID:       networkid.UserLoginID(accountID),
			BridgeID: user.BridgeID,
			UserMXID: user.MXID,
		},
		Bridge: user.Bridge,
		User:   user,
		Client: &whatsappLineageClient{},
	}
}

func completeLineageStep(login *bridgev2.UserLogin, completeID networkid.UserLoginID) *bridgev2.LoginStep {
	return &bridgev2.LoginStep{
		Type: bridgev2.LoginStepTypeComplete,
		CompleteParams: &bridgev2.LoginCompleteParams{
			UserLoginID: completeID,
			UserLogin:   login,
		},
	}
}

func TestWhatsAppValidCompletePersistsActualLineageMarker(t *testing.T) {
	allowComplete := make(chan struct{})
	var releaseOnce sync.Once
	connected := make(chan struct{}, 1)
	var runtime *Runtime
	runtime = openWhatsAppLineageRuntime(t, func(user *bridgev2.User) *whatsappLineageLoginProcess {
		return &whatsappLineageLoginProcess{
			wait: func(ctx context.Context) (*bridgev2.LoginStep, error) {
				<-allowComplete
				login, err := user.NewLogin(ctx, &database.UserLogin{
					ID:         networkid.UserLoginID("valid-account"),
					RemoteName: "Valid fixture",
				}, &bridgev2.NewLoginParams{LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
					login.Client = &whatsappLineageClient{connected: connected}
					return nil
				}})
				if err != nil {
					return nil, err
				}
				login.Client.Connect(user.Bridge.BackgroundCtx)
				return completeLineageStep(login, login.ID), nil
			},
			cancel: func() {},
		}
	})
	t.Cleanup(func() { releaseOnce.Do(func() { close(allowComplete) }) })
	status := startWhatsAppLineagePhoneFlow(t, runtime)
	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, status.AttemptID, "+60123456789"); err != nil {
		t.Fatal(err)
	}
	pairingJSON, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	var pairing loginStatus
	if err := json.Unmarshal([]byte(pairingJSON), &pairing); err != nil || pairing.Status != "pairing_code_ready" {
		t.Fatalf("pairing status = %+v, %v", pairing, err)
	}
	releaseOnce.Do(func() { close(allowComplete) })
	terminalJSON, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	var terminal loginStatus
	if err := json.Unmarshal([]byte(terminalJSON), &terminal); err != nil || terminal.Status != "linked" || terminal.AccountID != "valid-account" {
		t.Fatalf("linked status = %+v, %v", terminal, err)
	}
	select {
	case <-connected:
	case <-time.After(3 * time.Second):
		t.Fatal("valid login client was not connected")
	}
	var connectionID, attemptID, epoch string
	if err := runtime.db.QueryRow(`SELECT connection_id, attempt_id, epoch FROM local_account_lineage WHERE network='whatsapp' AND account_id='valid-account'`).Scan(&connectionID, &attemptID, &epoch); err != nil {
		t.Fatal(err)
	}
	if connectionID != runtime.store.ConnectionID() || attemptID != status.AttemptID || len(epoch) != 48 {
		t.Fatalf("first-link marker = connection:%q attempt:%q epoch:%q", connectionID, attemptID, epoch)
	}
}

func TestWhatsAppLineageStorageFailureKeepsTruthfulLinkedStatus(t *testing.T) {
	allowComplete := make(chan struct{})
	var releaseOnce sync.Once
	connected := make(chan struct{}, 1)
	runtime := openWhatsAppLineageRuntime(t, func(user *bridgev2.User) *whatsappLineageLoginProcess {
		return &whatsappLineageLoginProcess{
			wait: func(ctx context.Context) (*bridgev2.LoginStep, error) {
				<-allowComplete
				login, err := user.NewLogin(ctx, &database.UserLogin{
					ID:         networkid.UserLoginID("marker-failure-account"),
					RemoteName: "Marker failure fixture",
				}, &bridgev2.NewLoginParams{LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
					login.Client = &whatsappLineageClient{connected: connected}
					return nil
				}})
				if err != nil {
					return nil, err
				}
				login.Client.Connect(user.Bridge.BackgroundCtx)
				return completeLineageStep(login, login.ID), nil
			},
			cancel: func() {},
		}
	})
	t.Cleanup(func() { releaseOnce.Do(func() { close(allowComplete) }) })
	if _, err := runtime.db.Exec(`CREATE TRIGGER reject_lineage BEFORE INSERT ON local_account_lineage BEGIN SELECT RAISE(ABORT, 'offline marker failure'); END`); err != nil {
		t.Fatal(err)
	}
	status := startWhatsAppLineagePhoneFlow(t, runtime)
	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, status.AttemptID, "+60123456789"); err != nil {
		t.Fatal(err)
	}
	pairingJSON, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	var pairing loginStatus
	if err := json.Unmarshal([]byte(pairingJSON), &pairing); err != nil || pairing.Status != "pairing_code_ready" {
		t.Fatalf("pairing status = %+v, %v", pairing, err)
	}
	releaseOnce.Do(func() { close(allowComplete) })
	terminalJSON, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, status.AttemptID)
	if err != nil {
		t.Fatal(err)
	}
	var terminal loginStatus
	if err := json.Unmarshal([]byte(terminalJSON), &terminal); err != nil || terminal.Status != "linked" || terminal.AccountID != "marker-failure-account" {
		t.Fatalf("network-linked status was lost on lineage storage failure: %+v, %v", terminal, err)
	}
	var markerCount int
	if err := runtime.db.QueryRow(`SELECT COUNT(*) FROM local_account_lineage WHERE account_id='marker-failure-account'`).Scan(&markerCount); err != nil || markerCount != 0 {
		t.Fatalf("failed marker transaction persisted a row: count=%d, err=%v", markerCount, err)
	}
}
