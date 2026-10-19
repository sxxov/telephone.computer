package mobile

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	wa "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"maunium.net/go/mautrix/bridgev2"
)

// Every wait of the WhatsApp phone login has a budget (C131): a step that
// outlasts it fails the attempt with a code, and the next attempt can start.

type budgetConnector struct {
	bridgev2.NetworkConnector
	process *budgetProcess
}

func (connector *budgetConnector) CreateLogin(context.Context, *bridgev2.User, string) (bridgev2.LoginProcess, error) {
	return connector.process, nil
}

// budgetProcess is a login whose steps the test writes; a step left nil
// answers as a healthy connector would.
type budgetProcess struct {
	start      func(context.Context) (*bridgev2.LoginStep, error)
	submit     func(context.Context, map[string]string) (*bridgev2.LoginStep, error)
	wait       func(context.Context) (*bridgev2.LoginStep, error)
	cancelOnce sync.Once
	cancelled  chan struct{}
}

func (process *budgetProcess) Start(ctx context.Context) (*bridgev2.LoginStep, error) {
	if process.start != nil {
		return process.start(ctx)
	}
	return &bridgev2.LoginStep{
		Type:   bridgev2.LoginStepTypeUserInput,
		StepID: wa.LoginStepIDPhoneNumber,
		UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{{
			ID: "phone_number", Type: bridgev2.LoginInputFieldTypePhoneNumber,
		}}},
	}, nil
}

func (process *budgetProcess) SubmitUserInput(ctx context.Context, input map[string]string) (*bridgev2.LoginStep, error) {
	if process.submit != nil {
		return process.submit(ctx, input)
	}
	return &bridgev2.LoginStep{
		Type:   bridgev2.LoginStepTypeDisplayAndWait,
		StepID: wa.LoginStepIDCode,
		DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{
			Type: bridgev2.LoginDisplayTypeCode,
			Data: "ABCD-EFGH",
		},
	}, nil
}

func (process *budgetProcess) Wait(ctx context.Context) (*bridgev2.LoginStep, error) {
	if process.wait != nil {
		return process.wait(ctx)
	}
	<-ctx.Done()
	return nil, ctx.Err()
}

func (process *budgetProcess) Cancel() {
	process.cancelOnce.Do(func() { close(process.cancelled) })
}

// stalled is a step that waits for its context to end, as a connector that
// never hears from WhatsApp does.
func stalled[T any](ctx context.Context) (*T, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

func openBudgetRuntime(t *testing.T, process *budgetProcess, budgets pairingBudgets) *Runtime {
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
	process.cancelled = make(chan struct{})
	runtime.bridge.Network = &budgetConnector{NetworkConnector: runtime.bridge.Network, process: process}
	runtime.pairing = budgets
	return runtime
}

// shortBudgets lets a test wait out each budget in milliseconds; the one
// under test is the short one, the rest are long enough never to end first.
func shortBudgets(step string) pairingBudgets {
	const short, long = 60 * time.Millisecond, time.Minute
	budgets := pairingBudgets{prepare: long, number: long, codeRequest: long, link: long}
	switch step {
	case "prepare":
		budgets.prepare = short
	case "number":
		budgets.number = short
	case "codeRequest":
		budgets.codeRequest = short
	case "link":
		budgets.link = short
	}
	return budgets
}

func startBudgetAttempt(t *testing.T, runtime *Runtime) string {
	t.Helper()
	started, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatal(err)
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(started), &status); err != nil || status.Status != "starting" {
		t.Fatalf("start status = %+v, %v", status, err)
	}
	return status.AttemptID
}

func requireStatus(t *testing.T, runtime *Runtime, attemptID, want string) loginStatus {
	t.Helper()
	encoded, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, attemptID)
	if err != nil {
		t.Fatal(err)
	}
	var status loginStatus
	if err := json.Unmarshal([]byte(encoded), &status); err != nil {
		t.Fatal(err)
	}
	if status.Status != want {
		t.Fatalf("login status = %+v, want %s", status, want)
	}
	return status
}

func submitBudgetNumber(t *testing.T, runtime *Runtime, attemptID string) {
	t.Helper()
	if err := runtime.SubmitWhatsAppPhoneNumber(runtime.connectionID, runtime.generation, attemptID, "+60123456789"); err != nil {
		t.Fatal(err)
	}
}

// requireFailure checks the attempt failed with code, that the connector's
// login process was cancelled, and that a new attempt can start.
func requireFailure(t *testing.T, runtime *Runtime, process *budgetProcess, attemptID, code string) {
	t.Helper()
	failed := requireStatus(t, runtime, attemptID, "failed")
	if failed.Code != code {
		t.Fatalf("failure code = %q, want %q", failed.Code, code)
	}
	select {
	case <-process.cancelled:
	case <-time.After(3 * time.Second):
		t.Fatal("the connector's login process was not cancelled")
	}
	if _, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, attemptID); err == nil {
		t.Fatal("a failed attempt delivered a later status")
	}
	next, err := runtime.StartWhatsAppPhoneLogin(runtime.connectionID, runtime.generation)
	if err != nil {
		t.Fatalf("a failed attempt kept the next one from starting: %v", err)
	}
	var started loginStatus
	if err := json.Unmarshal([]byte(next), &started); err != nil {
		t.Fatal(err)
	}
	if err := runtime.CancelWhatsAppPhoneLogin(runtime.connectionID, runtime.generation, started.AttemptID); err != nil {
		t.Fatal(err)
	}
}

func TestWhatsAppPreparingPastItsBudgetFailsWithNoAnswer(t *testing.T) {
	process := &budgetProcess{start: stalled[bridgev2.LoginStep]}
	runtime := openBudgetRuntime(t, process, shortBudgets("prepare"))
	attemptID := startBudgetAttempt(t, runtime)
	requireFailure(t, runtime, process, attemptID, "source_no_answer")
}

func TestWhatsAppNumberNeverSentFailsWithNoAnswer(t *testing.T) {
	process := &budgetProcess{}
	runtime := openBudgetRuntime(t, process, shortBudgets("number"))
	attemptID := startBudgetAttempt(t, runtime)
	requireStatus(t, runtime, attemptID, "phone_number_required")
	requireFailure(t, runtime, process, attemptID, "source_no_answer")
}

func TestWhatsAppCodeRequestPastItsBudgetFailsWithNoAnswer(t *testing.T) {
	process := &budgetProcess{
		submit: func(ctx context.Context, _ map[string]string) (*bridgev2.LoginStep, error) {
			return stalled[bridgev2.LoginStep](ctx)
		},
	}
	runtime := openBudgetRuntime(t, process, shortBudgets("codeRequest"))
	attemptID := startBudgetAttempt(t, runtime)
	requireStatus(t, runtime, attemptID, "phone_number_required")
	submitBudgetNumber(t, runtime, attemptID)
	requireFailure(t, runtime, process, attemptID, "source_no_answer")
}

// The connector library bounds its own connection wait; its timeout, wrapped,
// is the same missing answer.
func TestWhatsAppConnectorsOwnConnectionTimeoutIsNoAnswer(t *testing.T) {
	process := &budgetProcess{
		submit: func(context.Context, map[string]string) (*bridgev2.LoginStep, error) {
			return nil, fmt.Errorf("failed to wait for connection: %w", context.DeadlineExceeded)
		},
	}
	runtime := openBudgetRuntime(t, process, shortBudgets(""))
	attemptID := startBudgetAttempt(t, runtime)
	requireStatus(t, runtime, attemptID, "phone_number_required")
	submitBudgetNumber(t, runtime, attemptID)
	requireFailure(t, runtime, process, attemptID, "source_no_answer")
}

// A reason the connector gives on purpose is still reported as it was, not as
// a missing answer.
func TestWhatsAppRateLimitIsReportedAsItWas(t *testing.T) {
	process := &budgetProcess{
		submit: func(context.Context, map[string]string) (*bridgev2.LoginStep, error) {
			return nil, wa.ErrRateLimitedByWhatsApp
		},
	}
	runtime := openBudgetRuntime(t, process, shortBudgets(""))
	attemptID := startBudgetAttempt(t, runtime)
	requireStatus(t, runtime, attemptID, "phone_number_required")
	submitBudgetNumber(t, runtime, attemptID)
	requireFailure(t, runtime, process, attemptID, "rate_limited")
}

// The code that is never entered ends as the code running out, which the app
// shows as expired.
func TestWhatsAppCodeNeverEnteredFailsAsTimedOut(t *testing.T) {
	process := &budgetProcess{}
	runtime := openBudgetRuntime(t, process, shortBudgets("link"))
	attemptID := startBudgetAttempt(t, runtime)
	requireStatus(t, runtime, attemptID, "phone_number_required")
	submitBudgetNumber(t, runtime, attemptID)
	code := requireStatus(t, runtime, attemptID, "pairing_code_ready")
	if code.PairingCode != "ABCD-EFGH" {
		t.Fatalf("pairing code = %q", code.PairingCode)
	}
	requireFailure(t, runtime, process, attemptID, "source_timeout")
}

// A cancel is not a missing answer: the attempt ends without a failure status.
func TestWhatsAppCancelBeforeABudgetEndsWithoutFailure(t *testing.T) {
	process := &budgetProcess{}
	runtime := openBudgetRuntime(t, process, shortBudgets("link"))
	attemptID := startBudgetAttempt(t, runtime)
	requireStatus(t, runtime, attemptID, "phone_number_required")
	submitBudgetNumber(t, runtime, attemptID)
	requireStatus(t, runtime, attemptID, "pairing_code_ready")
	if err := runtime.CancelWhatsAppPhoneLogin(runtime.connectionID, runtime.generation, attemptID); err != nil {
		t.Fatal(err)
	}
	if _, err := runtime.NextWhatsAppPhoneLoginStep(runtime.connectionID, runtime.generation, attemptID); err == nil {
		t.Fatal("a cancelled attempt delivered a status")
	}
}

// The app tells the person to unlink first by this text, so it is fixed.
func TestWhatsAppRelinkRefusalKeepsTheTextTheAppMatches(t *testing.T) {
	const text = "WhatsApp account relinking requires review"
	if errWhatsAppRelinkRequiresReview.Error() != text {
		t.Fatalf("relink refusal = %q, want %q", errWhatsAppRelinkRequiresReview, text)
	}
}

func TestDefaultPairingBudgetsCoverTheLibraryAndTheCodeCountdown(t *testing.T) {
	budgets := defaultPairingBudgets()
	if budgets.codeRequest <= 0 || budgets.link < 3*time.Minute || budgets.prepare <= 0 || budgets.number <= 0 {
		t.Fatalf("budgets = %+v", budgets)
	}
	var runtime Runtime
	if runtime.pairingBudgets() != budgets {
		t.Fatal("a runtime without set budgets uses the defaults")
	}
	runtime.pairing = shortBudgets("prepare")
	if runtime.pairingBudgets() != shortBudgets("prepare") {
		t.Fatal("a runtime with set budgets uses them")
	}
}
