package account

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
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
			{Type: bridgev2.LoginInputFieldTypePhoneNumber, ID: "phone_number", Name: "Phone number"}}}}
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

// relinkable is a login process that can start on an account it replaces, as mautrix-whatsapp's can: the call names
// the account.
type relinkable struct{ *script }

var _ bridgev2.LoginProcessWithOverride = relinkable{}

func (p relinkable) StartWithOverride(ctx context.Context, old *bridgev2.UserLogin) (*bridgev2.LoginStep, error) {
	return p.invoke(ctx, "relink "+string(old.ID), nil)
}

// addLogin links the account id on the service's bridge, as its connector would, and has it report state.
func addLogin(t *testing.T, c *Service, id networkid.UserLoginID, state status.BridgeState) *bridgev2.UserLogin {
	br, _, err := c.loadBridge()
	if err != nil {
		t.Fatal(err)
	}
	user, err := br.GetUserByMXID(t.Context(), bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	ul, err := user.NewLogin(t.Context(), &database.UserLogin{ID: id}, nil)
	if err != nil {
		t.Fatal(err)
	}
	ul.BridgeState.Send(state)
	synctest.Wait()
	return ul
}

// A relink starts only on an account the network signed out, whose state asks the user to log in again, and only
// through a process that can start on the account it replaces. Any other fails with the core's own words before the
// connector is called, and its process is canceled: a key that names no account, an account still linked, one
// temporarily banned, which keeps its device and asks for a restart, and a process that cannot relink.
func TestARelinkStartsOnlyOnAnAccountTheNetworkSignedOut(t *testing.T) {
	t.Parallel()
	signedOut := status.BridgeState{StateEvent: status.StateBadCredentials}
	for name, tc := range map[string]struct {
		state   *status.BridgeState // the account's last state; nil for no account
		process func(*script) bridgev2.LoginProcess
		want    string
	}{
		"no account": {process: func(s *script) bridgev2.LoginProcess { return relinkable{s} }, want: failedRelinkGone},
		"still linked": {state: &status.BridgeState{StateEvent: status.StateConnected},
			process: func(s *script) bridgev2.LoginProcess { return relinkable{s} }, want: failedRelinkLinked},
		"temporarily banned": {state: &status.BridgeState{StateEvent: status.StateBadCredentials,
			UserAction: status.UserActionRestart},
			process: func(s *script) bridgev2.LoginProcess { return relinkable{s} }, want: failedRelinkLinked},
		"a process that cannot relink": {state: &signedOut,
			process: func(s *script) bridgev2.LoginProcess { return s }, want: failedRelinkUnsupported},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := newScript()
				c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return tc.process(s) })
				defer stop()
				if tc.state != nil {
					addLogin(t, c, "old", *tc.state)
				}
				started, err := c.StartLink(t.Context(), &corev1.StartLinkRequest{FlowKey: flow,
					RelinkAccountKey: canon.FormatAccountKey("testnet", "old")})
				if err != nil {
					t.Fatal(err)
				}
				o := observeLink(c, started.GetLinkKey())
				if got := o.readShown(t).GetKind().GetFailed().GetMessage(); got != tc.want {
					t.Errorf("the relink shows %q; want it failed with %q", got, tc.want)
				}
				s.checkIdle(t)
				if s.canceled.Load() != 1 {
					t.Errorf("the refused relink's process was canceled %d times; want once", s.canceled.Load())
				}
			})
		})
	}
}

// A relink starts the connector on the signed-out account, and completes under its key. One the user canceled as the
// connector completed it keeps the account and its chats, as the core's Close keeps a late link: the account was the
// user's before the relink began, and unlinking it would erase the chats the relink exists to keep.
func TestARelinkCanceledAsItCompletesKeepsTheAccount(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newScript()
		s.deaf = true
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return relinkable{s} })
		defer stop()
		ul := addLogin(t, c, "old", status.BridgeState{StateEvent: status.StateBadCredentials})
		st, err := c.loadStore()
		if err != nil {
			t.Fatal(err)
		}
		chat := canon.FormatChatKey("testnet", "old", "chat")
		if err := st.Write(t.Context(), func(q *coredb.Queries) error {
			account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: "testnet", LoginID: "old"})
			if err != nil {
				return err
			}
			_, err = q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: chat, AccountID: account, Capabilities: "{}"})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		started, err := c.StartLink(t.Context(), &corev1.StartLinkRequest{FlowKey: flow,
			RelinkAccountKey: canon.FormatAccountKey("testnet", "old")})
		if err != nil {
			t.Fatal(err)
		}
		if got := <-s.calls; got.method != "relink old" {
			t.Fatalf("the relink called %s; want the connector started on the old account", got.method)
		}
		if _, err := c.CancelLink(t.Context(), &corev1.CancelLinkRequest{LinkKey: started.GetLinkKey()}); err != nil {
			t.Fatal(err)
		}
		s.replies <- reply{step: &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
			CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: ul.ID, UserLogin: ul}}}
		synctest.Wait()
		br, _, err := c.loadBridge()
		if err != nil {
			t.Fatal(err)
		}
		if br.GetCachedUserLoginByID("old") == nil || ul.Client.(*remote).loggedOut.Load() != 0 {
			t.Error("the relink canceled as it completed unlinked the account")
		}
		if err := st.Read(t.Context(), func(q *coredb.Queries) error {
			_, err := q.LoadChat(t.Context(), chat)
			return err
		}); err != nil {
			t.Errorf("the account's chat is gone after the canceled relink: %v", err)
		}
	})
}
