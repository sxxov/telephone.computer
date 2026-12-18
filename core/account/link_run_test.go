package account

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"go.mau.fi/util/l10n"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// script is a login process whose every call the test answers, as a connector's would be: each call the core makes
// arrives on calls, and returns what the test sends on replies, or its context's error once that ends. A deaf script
// waits for the test's reply whatever its context, as a connector does that finishes linking after it is canceled.
type script struct {
	calls    chan call
	replies  chan reply
	canceled atomic.Int32
	deaf     bool
}

// call is one call the core made to a login process, with the values it submitted.
type call struct {
	method string
	values map[string]string
}

// reply is a login process's answer to a call.
type reply struct {
	step *bridgev2.LoginStep
	err  error
}

var (
	_ bridgev2.LoginProcessDisplayAndWait = (*script)(nil)
	_ bridgev2.LoginProcessUserInput      = (*script)(nil)
	_ bridgev2.LoginProcessCookies        = (*script)(nil)
)

func newScript() *script { return &script{calls: make(chan call), replies: make(chan reply)} }

func (s *script) invoke(ctx context.Context, method string, values map[string]string) (*bridgev2.LoginStep, error) {
	select {
	case s.calls <- call{method: method, values: values}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	done := ctx.Done()
	if s.deaf {
		done = nil
	}
	select {
	case r := <-s.replies:
		return r.step, r.err
	case <-done:
		return nil, ctx.Err()
	}
}

func (s *script) Start(ctx context.Context) (*bridgev2.LoginStep, error) {
	return s.invoke(ctx, "start", nil)
}

func (s *script) Wait(ctx context.Context) (*bridgev2.LoginStep, error) {
	return s.invoke(ctx, "wait", nil)
}

func (s *script) SubmitUserInput(ctx context.Context, values map[string]string) (*bridgev2.LoginStep, error) {
	return s.invoke(ctx, "input", values)
}

func (s *script) SubmitCookies(ctx context.Context, values map[string]string) (*bridgev2.LoginStep, error) {
	return s.invoke(ctx, "cookies", values)
}

func (s *script) Cancel() { s.canceled.Add(1) }

// expectCall has the core's next call to s be method, and replies to it with step and err.
func (s *script) expectCall(t *testing.T, method string, step *bridgev2.LoginStep, err error) call {
	got := <-s.calls
	if got.method != method {
		t.Fatalf("the core called %s; want %s", got.method, method)
	}
	s.replies <- reply{step: step, err: err}
	return got
}

// checkIdle fails t if the core is calling s, once every goroutine in the bubble waits.
func (s *script) checkIdle(t *testing.T) {
	synctest.Wait()
	select {
	case got := <-s.calls:
		t.Fatalf("the core called %s with %d values; want no call", got.method, len(got.values))
	default:
	}
}

// cookiesOnly is a login process that asks only for cookies, as mautrix-meta's does: it has no user input step.
type cookiesOnly struct{ s *script }

var _ bridgev2.LoginProcessCookies = cookiesOnly{}

func (p cookiesOnly) Start(ctx context.Context) (*bridgev2.LoginStep, error) { return p.s.Start(ctx) }

func (p cookiesOnly) SubmitCookies(ctx context.Context, values map[string]string) (*bridgev2.LoginStep, error) {
	return p.s.SubmitCookies(ctx, values)
}

func (p cookiesOnly) Cancel() { p.s.Cancel() }

// makeRun returns a run of process, a link on the test network's flow over no bridge, whose time runs out linkLife from
// now.
func makeRun(t *testing.T, process bridgev2.LoginProcess) *linkRun {
	r := makeLinkRun(t.Context(), "testnet/code", "", "testnet", nil, nil, nil, process)
	t.Cleanup(r.cancel)
	return r
}

// readRow returns the run's one row, or nil for none.
func readRow(r *linkRun) *corev1.LinkStep {
	rows, _, _ := r.readRows()
	if len(rows) == 0 {
		return nil
	}
	return rows[0]
}

// A run fails, and its process is canceled, when its connector fails it, gives no step, takes too long, or gives a
// step the apps do not draw: a passkey, client HTTP, or a display of a kind with no type. The connector's own message
// is shown when it gives one for the user (bridgev2.RespError); otherwise the core's, so an error's text never
// reaches the screen or the log.
func TestARunFailsWhenItsConnectorCannotGoOn(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		step    *bridgev2.LoginStep
		err     error
		timeout bool
		message string
	}{
		"the connector's message": {err: bridgev2.RespError{ErrCode: "X.RATE", Err: "Try again later"},
			message: "Try again later"},
		"an error for no user": {err: fmt.Errorf("pairing %s: %w", sink.Sentinel, io.EOF),
			message: failedNetwork},
		"no step":  {message: failedNetwork},
		"too long": {timeout: true, message: failedTimeout},
		"a passkey": {step: &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeWebAuthn, StepID: "passkey",
			WebAuthnParams: &bridgev2.LoginWebAuthnParams{URL: "https://example.com"}}, message: failedPasskey},
		"client HTTP": {step: &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeClientHTTP, StepID: "http",
			ClientHTTPParams: &bridgev2.LoginClientHTTPParams{URL: "https://example.com"}}, message: failedStep},
		"an unknown display": {step: &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "hologram",
			DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: "hologram", Data: sink.Sentinel}},
			message: failedStep},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				s := newScript()
				r := makeRun(t, s)
				ran := make(chan struct{})
				go func() {
					r.run(&Service{log: logging.New(log)})
					close(ran)
				}()
				if tc.timeout {
					<-s.calls
					time.Sleep(linkLife)
				} else {
					s.expectCall(t, "start", tc.step, tc.err)
				}
				<-ran
				if failed := readRow(r).GetKind().GetFailed(); failed.GetMessage() != tc.message {
					t.Errorf("the run ended with %v; want Failed with %q", readRow(r), tc.message)
				}
				if _, over, _ := r.readRows(); !over {
					t.Error("the failed run is not over")
				}
				if n := s.canceled.Load(); n != 1 {
					t.Errorf("the failed run's process was canceled %d times; want once", n)
				}
				sink.Clean(t, log, sink.FormatLine(slog.LevelWarn, "a link failed"))
			})
		})
	}
}

// Each step the connector gives shows as the run's one row, and says what the run does next: a display waits with the
// connector, a step that asks for values waits for them and keeps the step to check them against, and a complete step
// shows the linked account. A complete step that comes after the user ended the run unlinks it; after Close ended it,
// the account stays and nothing shows. Any other step after the run ended cancels it.
func TestEachStepShowsAsTheRunsRowAndSaysWhatTheRunDoesNext(t *testing.T) {
	t.Parallel()
	display := &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "qr",
		DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeQR, Data: "qr-1"}}
	input := &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeUserInput, StepID: "phone",
		UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{
			{Type: bridgev2.LoginInputFieldTypePhoneNumber, ID: "phone_number", Name: l10n.Unlocalized("Phone number")}}}}
	cookies := &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeCookies, StepID: "cookies",
		CookiesParams: &bridgev2.LoginCookiesParams{URL: "https://example.com/sign-in",
			Fields: []bridgev2.LoginCookieField{{ID: "session"}}}}
	complete := &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
		CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: "account"}}
	for name, tc := range map[string]struct {
		process bridgev2.LoginProcess
		step    *bridgev2.LoginStep
		ended   func(r *linkRun) // nil for a run still going
		next    runNext
		row     func(row *corev1.LinkStep) bool
		asks    bool
	}{
		"a display": {step: display, next: waiting, row: func(row *corev1.LinkStep) bool {
			return row.GetKind().GetDisplayAndWait().GetDisplay() == corev1.LinkDisplay_LINK_DISPLAY_QR &&
				row.GetKind().GetDisplayAndWait().GetData() == "qr-1"
		}},
		"a user input step": {step: input, next: asking, asks: true, row: func(row *corev1.LinkStep) bool {
			return row.GetKind().GetUserInput().GetFields()[0].GetType() == corev1.LinkFieldType_LINK_FIELD_TYPE_PHONE_NUMBER
		}},
		"a cookies step": {process: cookiesOnly{newScript()}, step: cookies, next: asking, asks: true,
			row: func(row *corev1.LinkStep) bool {
				return row.GetKind().GetCookies().GetUrl() == "https://example.com/sign-in"
			}},
		"a user input step its process cannot answer": {process: cookiesOnly{newScript()}, step: input, next: failed,
			row: func(row *corev1.LinkStep) bool { return row.GetKind().GetFailed().GetMessage() == failedStep }},
		"a complete step": {step: complete, next: completed, row: func(row *corev1.LinkStep) bool {
			return row.GetKind().GetComplete().GetAccountKey() == canon.FormatAccountKey("testnet", "account")
		}},
		"a complete step after the user ended the run": {step: complete, next: unlinking,
			ended: func(r *linkRun) { r.end(true) }, row: func(row *corev1.LinkStep) bool { return row == nil }},
		"a complete step after Close ended the run": {step: complete, next: completed,
			ended: func(r *linkRun) { r.end(false) }, row: func(row *corev1.LinkStep) bool { return row == nil }},
		"a display after the run ended": {step: display, next: canceled,
			ended: func(r *linkRun) { r.end(true) }, row: func(row *corev1.LinkStep) bool { return row == nil }},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			process := tc.process
			if process == nil {
				process = newScript()
			}
			r := makeRun(t, process)
			if tc.ended != nil {
				tc.ended(r)
			}
			if next := r.advanceStep(tc.step, nil); next != tc.next {
				t.Errorf("the run goes on as %d; want %d", next, tc.next)
			}
			if row := readRow(r); !tc.row(row) {
				t.Errorf("the run shows %v", row)
			}
			if asks := r.step == tc.step; asks != tc.asks {
				t.Errorf("the run keeps the step to check values against: %t; want %t", asks, tc.asks)
			}
		})
	}
}

// A link records its account as the connector completes it, so accounts number in the order they were linked: before
// either login's first report reaches the Matrix side, and whatever order bridgev2's status queues then drain in.
func TestALinkRecordsItsAccountInLinkOrderWhateverOrderItsReportsArriveIn(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		process := newScript()
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return process })
		defer stop()
		ctx := t.Context()
		br, _, err := c.loadBridge()
		if err != nil {
			t.Fatal(err)
		}
		user, err := br.GetUserByMXID(ctx, bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		var logins []*bridgev2.UserLogin
		for _, id := range []networkid.UserLoginID{"first", "second"} {
			link := observeLink(c, startLink(t, c))
			login, err := user.NewLogin(ctx, &database.UserLogin{ID: id}, nil)
			if err != nil {
				t.Fatal(err)
			}
			process.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
				CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: id, UserLogin: login}}, nil)
			if got := link.readShown(t).GetKind().GetComplete().GetAccountKey(); got != canon.FormatAccountKey("testnet", string(id)) {
				t.Fatalf("link %d did not complete as its account", len(logins)+1)
			}
			if err := link.readEnding(t); err != nil {
				t.Fatal(err)
			}
			logins = append(logins, login)
		}
		st, err := c.loadStore()
		if err != nil {
			t.Fatal(err)
		}
		checkLinkOrder(t, st, logins, "before any report")
		for i := len(logins) - 1; i >= 0; i-- {
			report := status.BridgeState{StateEvent: status.StateConnecting}.Fill(logins[i])
			if err := br.Matrix.SendBridgeStatus(ctx, &report); err != nil {
				t.Fatal(err)
			}
		}
		checkLinkOrder(t, st, logins, "after the reports arrived in reverse")
	})
}

// A link whose login bridgev2 deleted before the run recorded it, as an unlink just after Complete deletes it, records
// no account, so an account already erased never comes back.
func TestALinkWhoseLoginIsGoneRecordsNoAccount(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var log sink.Writer
		process := newScript()
		c, stop := startLinking(t, &log, func() bridgev2.LoginProcess { return process })
		defer stop()
		ctx := t.Context()
		br, _, err := c.loadBridge()
		if err != nil {
			t.Fatal(err)
		}
		user, err := br.GetUserByMXID(ctx, bridge.UserID)
		if err != nil {
			t.Fatal(err)
		}
		link := observeLink(c, startLink(t, c))
		login, err := user.NewLogin(ctx, &database.UserLogin{ID: "gone"}, nil)
		if err != nil {
			t.Fatal(err)
		}
		login.Delete(ctx, status.BridgeState{StateEvent: status.StateLoggedOut}, bridgev2.DeleteOpts{BlockingCleanup: true})
		process.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
			CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: login.ID, UserLogin: login}}, nil)
		if err := link.readEnding(t); err != nil {
			t.Fatal(err)
		}
		st, err := c.loadStore()
		if err != nil {
			t.Fatal(err)
		}
		if logins, err := st.ListAccountLogins(ctx, "testnet"); err != nil || len(logins) != 0 {
			t.Errorf("core.sqlite holds %d accounts (%v); want none", len(logins), err)
		}
		if strings.Contains(log.String(), "not recorded") {
			t.Error("the run logged an error for a login that was gone")
		}
	})
}

// checkLinkOrder fails t unless core.sqlite holds an account for each login, numbered in the order logins lists them.
func checkLinkOrder(t *testing.T, st *store.Store, logins []*bridgev2.UserLogin, when string) {
	var ids []int64
	if err := st.Read(t.Context(), func(q *coredb.Queries) error {
		for _, login := range logins {
			row, err := q.FindAccount(t.Context(), coredb.FindAccountParams{Network: "testnet", LoginID: string(login.ID)})
			if err != nil {
				return err
			}
			ids = append(ids, row.ID)
		}
		return nil
	}); err != nil {
		t.Fatalf("%s, the linked accounts could not be read: %v", when, err)
	}
	if !slices.IsSorted(ids) {
		t.Errorf("%s, the accounts number %v in link order; want ascending", when, ids)
	}
}
