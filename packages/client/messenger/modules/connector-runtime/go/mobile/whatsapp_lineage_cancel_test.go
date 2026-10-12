package mobile

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	sqlite3 "github.com/mattn/go-sqlite3"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"telephone.computer/connector-runtime/localmatrix"
)

// awaitBridgePostStart returns once the PostStart goroutine that Open's
// bridge.Start launches has finished. PostStart reads bridge.Network and ends
// by storing the bridge info version, so replacing bridge.Network before that
// write is a data race (a torn interface read once faulted the test process).
func awaitBridgePostStart(t *testing.T, runtime *Runtime) {
	t.Helper()
	stored := make(chan struct{}, 1)
	ctx := context.Background()
	conn, err := runtime.db.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	err = conn.Raw(func(driverConn any) error {
		sqliteConn, ok := driverConn.(*sqlite3.SQLiteConn)
		if !ok {
			return fmt.Errorf("writer connection is %T", driverConn)
		}
		return sqliteConn.RegisterFunc("bridge_info_stored", func() int64 {
			select {
			case stored <- struct{}{}:
			default:
			}
			return 0
		}, false)
	})
	var done bool
	if err == nil {
		_, err = conn.ExecContext(ctx, `CREATE TEMP TRIGGER bridge_info_stored AFTER INSERT ON kv_store
			WHEN NEW.key = 'bridge_info_version' BEGIN SELECT bridge_info_stored(); END`)
	}
	if err == nil {
		err = conn.QueryRowContext(ctx, `SELECT EXISTS (
			SELECT 1 FROM kv_store WHERE key = 'bridge_info_version'
		)`).Scan(&done)
	}
	if closeErr := conn.Close(); err != nil || closeErr != nil {
		t.Fatalf("watch bridge post-start: %v, %v", err, closeErr)
	}
	if done {
		return
	}
	select {
	case <-stored:
	case <-time.After(3 * time.Second):
		t.Fatal("bridge post-start did not store its info version")
	}
}

// lineageGate parks the runtime's lineage marker transaction until the test
// opens it.
type lineageGate struct {
	entered chan struct{}
	release chan struct{}
	once    sync.Once
}

func (gate *lineageGate) park() {
	gate.entered <- struct{}{}
	<-gate.release
}

func (gate *lineageGate) open() {
	gate.once.Do(func() { close(gate.release) })
}

// installLineageGate parks the lineage transaction on the runtime's single
// writer connection, after runWhatsAppLogin has found the attempt active:
// inside the marker INSERT (atCommit false), or inside COMMIT once database/sql
// has decided to commit (atCommit true). A connection-scoped SQL function, TEMP
// trigger and commit hook do it, so production code has no hook of its own.
func installLineageGate(t *testing.T, runtime *Runtime, atCommit bool) *lineageGate {
	t.Helper()
	gate := &lineageGate{entered: make(chan struct{}, 1), release: make(chan struct{})}
	t.Cleanup(gate.open)
	var inserted atomic.Bool
	ctx := context.Background()
	conn, err := runtime.db.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := conn.Close(); err != nil {
			t.Errorf("release writer connection: %v", err)
		}
	}()
	err = conn.Raw(func(driverConn any) error {
		sqliteConn, ok := driverConn.(*sqlite3.SQLiteConn)
		if !ok {
			return fmt.Errorf("writer connection is %T", driverConn)
		}
		if atCommit {
			sqliteConn.RegisterCommitHook(func() int {
				if inserted.Swap(false) {
					gate.park()
				}
				return 0
			})
		}
		return sqliteConn.RegisterFunc("lineage_gate", func() int64 {
			if atCommit {
				inserted.Store(true)
			} else {
				gate.park()
			}
			return 0
		}, false)
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecContext(ctx, `CREATE TEMP TRIGGER lineage_gate BEFORE INSERT ON local_account_lineage
		BEGIN SELECT lineage_gate(); END`); err != nil {
		t.Fatal(err)
	}
	return gate
}

// cancelParkedLineage completes a valid phone login, parks its lineage marker
// transaction at the gate, cancels the attempt while it is parked, then opens
// the gate and returns once Cancel has returned.
func cancelParkedLineage(t *testing.T, atCommit bool) (*Runtime, loginStatus) {
	t.Helper()
	attemptCtx := make(chan context.Context, 1)
	runtime := openWhatsAppLineageRuntime(t, func(user *bridgev2.User) *whatsappLineageLoginProcess {
		return &whatsappLineageLoginProcess{
			wait: func(ctx context.Context) (*bridgev2.LoginStep, error) {
				attemptCtx <- ctx
				login, err := user.NewLogin(ctx, &database.UserLogin{
					ID:         networkid.UserLoginID("parked-account"),
					RemoteName: "Parked lineage fixture",
				}, &bridgev2.NewLoginParams{LoadUserLogin: func(_ context.Context, login *bridgev2.UserLogin) error {
					login.Client = &whatsappLineageClient{}
					return nil
				}})
				if err != nil {
					return nil, err
				}
				return completeLineageStep(login, login.ID), nil
			},
			cancel: func() {},
		}
	})
	gate := installLineageGate(t, runtime, atCommit)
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
	var ctx context.Context
	select {
	case ctx = <-attemptCtx:
	case <-time.After(3 * time.Second):
		t.Fatal("login fixture did not reach Wait")
	}
	select {
	case <-gate.entered:
	case <-time.After(3 * time.Second):
		t.Fatal("lineage transaction did not reach the gate")
	}
	cancelDone := make(chan struct{})
	go func() {
		cancelWhatsAppAttempt(t, runtime, status.AttemptID)
		close(cancelDone)
	}()
	select {
	case <-ctx.Done():
	case <-time.After(3 * time.Second):
		t.Fatal("cancellation did not reach the parked attempt")
	}
	gate.open()
	select {
	case <-cancelDone:
	case <-time.After(3 * time.Second):
		t.Fatal("cancellation did not wait for the lineage transaction")
	}
	return runtime, status
}

func requireCancelledAttemptClosed(t *testing.T, runtime *Runtime, attemptID string) {
	t.Helper()
	if _, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, attemptID); err == nil {
		t.Fatal("cancelled attempt delivered a later status")
	}
	logins, err := runtime.bridge.DB.UserLogin.GetAllForUser(context.Background(), localmatrix.OwnerID)
	if err != nil || len(logins) != 1 || logins[0].ID != networkid.UserLoginID("parked-account") {
		t.Fatalf("source login persistence = %+v, %v", logins, err)
	}
	if _, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation); err == nil {
		t.Fatal("persisted source login did not block a new first-pair flow")
	}
}

// A cancel that lands after the runtime found the attempt active, but before
// the marker commits, must leave no marker. The gate opens only once the
// attempt context is observably cancelled, so a record that ignores that
// context, or trusts only database/sql's derived one (cancelled a moment
// later), commits here.
func TestWhatsAppCancelAfterActiveCheckRollsBackLineage(t *testing.T) {
	runtime, status := cancelParkedLineage(t, false)
	var markers int
	if err := runtime.db.QueryRow(`SELECT COUNT(*) FROM local_account_lineage`).Scan(&markers); err != nil || markers != 0 {
		t.Fatalf("cancel before commit left lineage markers: count=%d, err=%v", markers, err)
	}
	requireCancelledAttemptClosed(t, runtime, status.AttemptID)
}

// Once COMMIT is running, a cancel can no longer undo the marker (plan 027: a
// commit before cancellation stays as historical evidence), but the attempt
// still publishes no linked status.
func TestWhatsAppCancelAfterLineageCommitDecisionSuppressesLinkedStatus(t *testing.T) {
	runtime, status := cancelParkedLineage(t, true)
	var attemptID string
	if err := runtime.db.QueryRow(`SELECT attempt_id FROM local_account_lineage WHERE account_id='parked-account'`).Scan(&attemptID); err != nil || attemptID != status.AttemptID {
		t.Fatalf("committed marker = %q, %v", attemptID, err)
	}
	requireCancelledAttemptClosed(t, runtime, status.AttemptID)
}
