package core

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/database"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/bridge"
	"telephone.computer/core/harness/network"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/templates"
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

// remote is a linked login's client: it counts the times bridgev2 logs it out of the network.
type remote struct {
	bridgev2.NetworkAPI
	loggedOut atomic.Int32
}

func (r *remote) LogoutRemote(context.Context) { r.loggedOut.Add(1) }

// Disconnect has nothing to end: the client has no connection.
func (r *remote) Disconnect() {}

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

// flow is the test network's one login flow, as LoginFlows keys it.
const flow = "testnet/code"

// startLinking returns a core running a network whose one flow's logins are each made by process, and what stops it.
// Its log goes to log.
func startLinking(t *testing.T, log io.Writer, process func() bridgev2.LoginProcess) (*Core, func()) {
	c := New(nil, nil, nil)
	c.log = logging.New(log)
	if _, err := c.Start(t.Context(), &corev1.StartRequest{DataDirectory: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	testnet := &network.Connector{ID: "testnet", Flows: []bridgev2.LoginFlow{{ID: "code", Name: "Pairing code",
		Description: "Type a code into the app"}}, Login: func(string) bridgev2.LoginProcess { return process() },
		Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &remote{} }}
	built, err := bridge.Build(templates.Empty.Open(t), bridge.New(c.store.Load(), t.TempDir(), logging.New(io.Discard)), testnet,
		&bridgeconfig.BridgeConfig{}, logging.New(io.Discard))
	if err != nil {
		t.Fatal(err)
	}
	br, err := network.Start(t.Context(), built, bridge.Stop, bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	c.bridge.Store(br.Bridge)
	return c, func() {
		if err := c.Close(); err != nil {
			t.Error(err)
		}
		br.Stop()
	}
}

// observer is an ObserveLogin stream as an app applies it: its rows after each update, and how it ended.
type observer struct {
	mu      sync.Mutex
	rows    []*corev1.LoginStep
	updates int
	ended   chan error
}

// observe follows the login in the background.
func observe(c *Core, key string) *observer {
	o := &observer{ended: make(chan error, 1)}
	go func() {
		o.ended <- c.ObserveLogin(context.Background(), &corev1.ObserveLoginRequest{LoginKey: key},
			func(update *corev1.ObserveLoginResponse) error {
				o.apply(update)
				return nil
			})
	}()
	return o
}

// apply applies update to the rows, as RowChange describes and an app does.
func (o *observer) apply(update *corev1.ObserveLoginResponse) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.updates++
	if update.GetSnapshot() {
		o.rows = update.GetRows()
		return
	}
	for _, change := range update.GetChanges() {
		switch {
		case change.GetRemove() != nil:
			o.rows = slices.DeleteFunc(o.rows, func(r *corev1.LoginStep) bool { return r.Key == change.GetRemove().Key })
		case change.GetInsert() != nil:
			at := slices.IndexFunc(o.rows, func(r *corev1.LoginStep) bool { return r.Key == change.GetInsert().AfterKey })
			o.rows = slices.Insert(o.rows, at+1, update.GetRows()[change.GetInsert().Row])
		case change.GetUpdate() != nil:
			row := update.GetRows()[change.GetUpdate().Row]
			o.rows[slices.IndexFunc(o.rows, func(r *corev1.LoginStep) bool { return r.Key == row.Key })] = row
		}
	}
}

// readShown returns the one row the observer shows once every goroutine in the bubble waits, failing t unless it shows
// one.
func (o *observer) readShown(t *testing.T) *corev1.LoginStep {
	synctest.Wait()
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.rows) != 1 {
		t.Fatalf("the login's screen shows %d rows; want one", len(o.rows))
	}
	return o.rows[0]
}

// count is how many updates the observer had, once every goroutine in the bubble waits.
func (o *observer) count() int {
	synctest.Wait()
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.updates
}

// end is how the stream ended, failing t if it has not.
func (o *observer) end(t *testing.T) error {
	synctest.Wait()
	select {
	case err := <-o.ended:
		return err
	default:
		t.Fatal("ObserveLogin goes on; want it ended")
		return nil
	}
}

func submit(t *testing.T, c *Core, key, step string, values map[string]string) bool {
	var inputs []*corev1.LoginInput
	for _, id := range slices.Sorted(maps.Keys(values)) {
		inputs = append(inputs, &corev1.LoginInput{Id: id, Value: values[id]})
	}
	response, err := c.SubmitLoginStep(t.Context(), &corev1.SubmitLoginStepRequest{LoginKey: key, StepKey: step,
		Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	return response.GetAccepted() != nil
}

func start(t *testing.T, c *Core) string {
	started, err := c.StartLogin(t.Context(), &corev1.StartLoginRequest{FlowKey: flow})
	if err != nil {
		t.Fatal(err)
	}
	return started.LoginKey
}

// A login asks for the user's input as bridgev2's connector gives its fields, and checks and cleans each value as
// bridgev2 does before the connector sees it: a value that fails stays on the step with its failure, and the
// connector gets only clean values. A submission for a step the login never showed, or a second one for the step the
// connector has, is refused.
func TestALoginAsksForInputAndChecksItFirst(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newScript()
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return s })
		defer stop()
		flows, err := c.LoginFlows(t.Context(), &corev1.LoginFlowsRequest{})
		if err != nil || len(flows.Flows) != 1 || flows.Flows[0].Key != flow || flows.Flows[0].NetworkName != "testnet" ||
			flows.Flows[0].Name != "Pairing code" || flows.Flows[0].Detail != "Type a code into the app" {
			t.Fatalf("LoginFlows: %v (%v); want the network's one flow", flows, err)
		}
		if _, err := c.StartLogin(t.Context(), &corev1.StartLoginRequest{FlowKey: "testnet/qr"}); !errors.Is(err, errNoFlow) {
			t.Fatalf("StartLogin of a flow no network lists: %v; want errNoFlow", err)
		}
		key := start(t, c)
		o := observe(c, key)
		s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeUserInput, StepID: "phone",
			Instructions: "Your number", UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{
				{Type: bridgev2.LoginInputFieldTypePhoneNumber, ID: "phone_number", Name: "Phone number"},
				{Type: bridgev2.LoginInputFieldTypeSelect, ID: "region", Name: "Region", Optional: true,
					Options: []string{"Asia", "Europe"}},
			}}}, nil)
		asked := o.readShown(t)
		fields := asked.GetKind().GetUserInput().GetFields()
		if asked.Instructions != "Your number" || len(fields) != 2 ||
			fields[0].Type != corev1.LoginFieldType_LOGIN_FIELD_TYPE_PHONE_NUMBER ||
			fields[1].Type != corev1.LoginFieldType_LOGIN_FIELD_TYPE_SELECT || !fields[1].Optional ||
			len(fields[1].Options) != 2 || fields[1].Options[1].Value != "Europe" {
			t.Fatalf("the first step shows %v; want the number and the optional region", asked)
		}
		if submit(t, c, key, "phone#0", map[string]string{"phone_number": "+60123"}) {
			t.Error("a submission for a step the login never showed was accepted")
		}
		if !submit(t, c, key, asked.Key, map[string]string{"phone_number": "60 12-345 6789"}) {
			t.Fatal("a number without its country code was refused; want accepted, and shown its failure")
		}
		s.checkIdle(t)
		if failed := o.readShown(t); failed.Key != asked.Key || failed.Error == "" {
			t.Fatalf("after a number without its country code the screen shows %v; want the step and its error", failed)
		}
		if !submit(t, c, key, asked.Key, map[string]string{"phone_number": "+60 12-345 6789"}) {
			t.Fatal("the number was refused")
		}
		if submit(t, c, key, asked.Key, map[string]string{"phone_number": "+60123456789"}) {
			t.Error("a second submission of a step the connector has was accepted")
		}
		got := s.expectCall(t, "input", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
			CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: "login"}}, nil)
		if want := map[string]string{"phone_number": "+60123456789", "region": ""}; !maps.Equal(got.values, want) {
			t.Errorf("the connector got %v; want the cleaned number and no region", got.values)
		}
	})
}

// A login shows each code the connector gives as a new row while the core waits with the connector, refuses a
// submission to a step that asks for nothing, and ends with the linked account's key, without canceling the process.
// A screen that opens once the login is over sees its last row.
func TestALoginShowsEachCodeUntilItLinks(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newScript()
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return s })
		defer stop()
		key := start(t, c)
		o := observe(c, key)
		if o.count() != 0 {
			t.Fatalf("the screen had %d updates before the first step; want none", o.count())
		}
		s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "code",
			Instructions: "Type the code", DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{
				Type: bridgev2.LoginDisplayTypeCode, Data: "ABCD-1234"}}, nil)
		first := o.readShown(t)
		if shows := first.GetKind().GetDisplayAndWait(); shows.GetDisplay() != corev1.LoginDisplay_LOGIN_DISPLAY_CODE ||
			shows.GetData() != "ABCD-1234" || first.Instructions != "Type the code" {
			t.Fatalf("the screen shows %v; want the code", first)
		}
		if submit(t, c, key, first.Key, nil) {
			t.Error("a submission for a step that asks for nothing was accepted")
		}
		s.expectCall(t, "wait", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "code",
			DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeCode,
				Data: "EFGH-5678"}}, nil)
		if second := o.readShown(t); second.Key == first.Key ||
			second.GetKind().GetDisplayAndWait().GetData() != "EFGH-5678" {
			t.Fatalf("the connector's new code shows as %v; want a new row", second)
		}
		s.expectCall(t, "wait", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
			CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: "login"}}, nil)
		account := canon.FormatAccountKey("testnet", "login")
		if done := o.readShown(t); done.GetKind().GetComplete().GetAccountKey() != account {
			t.Fatalf("the login ended with %v; want it complete as the new account", done)
		}
		if err := o.end(t); err != nil {
			t.Errorf("ObserveLogin ended with %v; want nil after the last row", err)
		}
		late := observe(c, key)
		if done := late.readShown(t); done.GetKind().GetComplete().GetAccountKey() != account {
			t.Errorf("a screen opened late shows %v; want the complete row", done)
		}
		if err := late.end(t); err != nil {
			t.Errorf("the late ObserveLogin ended with %v; want nil", err)
		}
		if n := s.canceled.Load(); n != 0 {
			t.Errorf("the complete login was canceled %d times; want none", n)
		}
	})
}

// cookiesOnly is a login process that asks only for cookies, as mautrix-meta's does: it has no user input step.
type cookiesOnly struct{ s *script }

var _ bridgev2.LoginProcessCookies = cookiesOnly{}

func (p cookiesOnly) Start(ctx context.Context) (*bridgev2.LoginStep, error) { return p.s.Start(ctx) }

func (p cookiesOnly) SubmitCookies(ctx context.Context, values map[string]string) (*bridgev2.LoginStep, error) {
	return p.s.SubmitCookies(ctx, values)
}

func (p cookiesOnly) Cancel() { p.s.Cancel() }

// cancels bounds the logins the race below runs, so the goroutine that drives each meets the accepted values and the
// cancel both ways around.
const cancels = 64

// A login canceled right after the core accepted its cookies hands the connector nothing: whichever the goroutine
// that drives it sees first, the values or the cancel, the process is canceled once, and the core never calls the
// connector for a step it no longer shows.
func TestACanceledLoginSubmitsNoAcceptedCookies(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var s *script
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return cookiesOnly{s} })
		defer stop()
		for range cancels {
			s = newScript()
			key := start(t, c)
			o := observe(c, key)
			s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeCookies, StepID: "cookies",
				CookiesParams: &bridgev2.LoginCookiesParams{URL: "https://example.com/login",
					Fields: []bridgev2.LoginCookieField{{ID: "session"}}}}, nil)
			if !submit(t, c, key, o.readShown(t).Key, map[string]string{"session": "s-value"}) {
				t.Fatal("the cookies were refused")
			}
			if _, err := c.CancelLogin(t.Context(), &corev1.CancelLoginRequest{LoginKey: key}); err != nil {
				t.Fatal(err)
			}
			s.checkIdle(t)
			if n := s.canceled.Load(); n != 1 {
				t.Fatalf("the canceled login's process was canceled %d times; want once", n)
			}
		}
	})
}

// A cookies step reaches the app as bridgev2's LoginCookiesParams give it, and the values the web view read reach the
// connector as they were read, once each required field has a value and each matches its pattern: until then the
// step shows the failure, and the connector gets nothing.
func TestACookiesStepReachesTheAppWhole(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newScript()
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return s })
		defer stop()
		key := start(t, c)
		o := observe(c, key)
		s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeCookies, StepID: "cookies",
			CookiesParams: &bridgev2.LoginCookiesParams{URL: "https://example.com/login", UserAgent: "Agent/1",
				InitialCookies: []bridgev2.LoginCookie{{Name: "checkpoint", Value: "c1", Domain: "example.com",
					Secure: true, HTTPOnly: true}},
				Fields: []bridgev2.LoginCookieField{{ID: "session", Required: true, Pattern: "^s",
					Sources: []bridgev2.LoginCookieFieldSource{
						{Type: bridgev2.LoginCookieTypeCookie, Name: "sid", CookieDomain: "example.com"},
						{Type: bridgev2.LoginCookieTypeRequestHeader, Name: "X-Session", RequestURLRegex: "/api/"},
					}}},
				ExtractJS: "Promise.resolve({})", WaitForURLPattern: "/home$", Hidden: true}}, nil)
		cookies := o.readShown(t).GetKind().GetCookies()
		field := cookies.GetFields()
		if cookies.GetUrl() != "https://example.com/login" || cookies.GetUserAgent() != "Agent/1" ||
			cookies.GetExtractJs() != "Promise.resolve({})" || cookies.GetWaitForUrlPattern() != "/home$" ||
			!cookies.GetHidden() || len(cookies.GetInitialCookies()) != 1 ||
			cookies.GetInitialCookies()[0].GetValue() != "c1" || !cookies.GetInitialCookies()[0].GetHttpOnly() ||
			len(field) != 1 || field[0].GetId() != "session" || !field[0].GetRequired() || field[0].GetPattern() != "^s" ||
			len(field[0].GetSources()) != 2 ||
			field[0].GetSources()[1].GetType() != corev1.LoginCookieSourceType_LOGIN_COOKIE_SOURCE_TYPE_REQUEST_HEADER ||
			field[0].GetSources()[1].GetRequestUrlRegex() != "/api/" ||
			field[0].GetSources()[0].GetCookieDomain() != "example.com" {
			t.Fatalf("the cookies step shows %v; want bridgev2's params whole", cookies)
		}
		for _, read := range []map[string]string{{}, {"session": "x-value"}} {
			if !submit(t, c, key, o.readShown(t).Key, read) {
				t.Fatalf("the cookies %v were refused; want accepted, and shown their failure", read)
			}
			s.checkIdle(t)
			if failure := o.readShown(t).Error; failure == "" || strings.Contains(failure, "x-value") {
				t.Errorf("the cookies %v show the failure %q; want the required field's, or its pattern's, without "+
					"the value", read, failure)
			}
		}
		if !submit(t, c, key, o.readShown(t).Key, map[string]string{"session": "s-value"}) {
			t.Fatal("the cookies were refused")
		}
		got := s.expectCall(t, "cookies", nil, errors.New("the session expired"))
		if !maps.Equal(got.values, map[string]string{"session": "s-value"}) {
			t.Errorf("the connector got %v; want the session the web view read", got.values)
		}
		if failed := o.readShown(t).GetKind().GetFailed(); failed.GetMessage() != failedNetwork {
			t.Errorf("a connector's error ended the login with %v; want Failed", failed)
		}
	})
}

// A login fails, and its process is canceled, when its connector fails it, gives no step, takes too long, or gives a
// step the apps do not draw: a passkey, client HTTP, or a display of a kind with no type. The connector's own message
// is shown when it gives one for the user (bridgev2.RespError); otherwise the core's, so an error's text never
// reaches the screen or the log.
func TestALoginFailsWhenItsConnectorCannotGoOn(t *testing.T) {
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
				c, stop := startLinking(t, log, func() bridgev2.LoginProcess { return s })
				defer stop()
				key := start(t, c)
				o := observe(c, key)
				if tc.timeout {
					<-s.calls
					time.Sleep(loginLife)
				} else {
					s.expectCall(t, "start", tc.step, tc.err)
				}
				if failed := o.readShown(t).GetKind().GetFailed(); failed.GetMessage() != tc.message {
					t.Errorf("the login ended with %v; want Failed with %q", o.readShown(t), tc.message)
				}
				if err := o.end(t); err != nil {
					t.Errorf("ObserveLogin ended with %v; want nil after the last row", err)
				}
				if n := s.canceled.Load(); n != 1 {
					t.Errorf("the failed login's process was canceled %d times; want once", n)
				}
				sink.Clean(t, log, sink.FormatLine(slog.LevelWarn, "a login failed"))
			})
		})
	}
}

// A login ends, and its process is canceled once the connector's step returns, when the user cancels it, when its flow
// starts again, and when the core closes, which waits for it. Its screen's row goes, and its stream ends.
func TestALoginEndsWhenCanceledRestartedOrClosed(t *testing.T) {
	t.Parallel()
	for name, end := range map[string]func(t *testing.T, c *Core, key string){
		"canceled": func(t *testing.T, c *Core, key string) {
			if _, err := c.CancelLogin(t.Context(), &corev1.CancelLoginRequest{LoginKey: key}); err != nil {
				t.Fatal(err)
			}
		},
		"restarted": func(t *testing.T, c *Core, _ string) { start(t, c) },
		"closed": func(t *testing.T, c *Core, _ string) {
			if err := c.Close(); err != nil {
				t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				first, second := newScript(), newScript()
				made := 0
				c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess {
					made++
					if made == 1 {
						return first
					}
					return second
				})
				defer stop()
				key := start(t, c)
				o := observe(c, key)
				first.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "qr",
					DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeQR,
						Data: "qr-1"}}, nil)
				shown := o.readShown(t)
				<-first.calls // the core waits with the connector
				end(t, c, key)
				if err := o.end(t); err != nil {
					t.Errorf("ObserveLogin ended with %v; want nil", err)
				}
				o.mu.Lock()
				if len(o.rows) != 0 {
					t.Errorf("the ended login's screen shows %v; want no rows", o.rows)
				}
				o.mu.Unlock()
				if n := first.canceled.Load(); n != 1 {
					t.Errorf("the ended login's process was canceled %d times; want once", n)
				}
				if submit(t, c, key, shown.Key, nil) {
					t.Error("a submission to the ended login was accepted")
				}
			})
		})
	}
}

// The connector may link the account after the login ended, as a connector that finishes its last step regardless
// does. A login whose time ran out shows it complete, and the core's Close keeps it; one the user canceled, or whose
// flow they started again, is logged out through bridgev2, so canceling leaves nothing linked.
func TestALoginLinkedAfterItEndedIsKeptOnlyIfTheUserDidNotCancelIt(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		end      func(t *testing.T, c *Core, key string) (wait func()) // nil lets the login's time run out
		unlinked bool
		shown    bool
	}{
		"canceled": {unlinked: true, end: func(t *testing.T, c *Core, key string) func() {
			if _, err := c.CancelLogin(t.Context(), &corev1.CancelLoginRequest{LoginKey: key}); err != nil {
				t.Fatal(err)
			}
			return func() {}
		}},
		"restarted": {unlinked: true, end: func(t *testing.T, c *Core, _ string) func() {
			start(t, c)
			return func() {}
		}},
		"too long": {shown: true}, // no end: the login's time runs out
		"closed": {end: func(t *testing.T, c *Core, _ string) func() {
			closed := make(chan error, 1)
			go func() { closed <- c.Close() }()
			synctest.Wait()
			return func() {
				if err := <-closed; err != nil {
					t.Error(err)
				}
			}
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := newScript()
				s.deaf = true
				c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return s })
				defer stop()
				br := c.bridge.Load()
				key := start(t, c)
				o := observe(c, key)
				s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "code",
					DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeCode,
						Data: "ABCD-1234"}}, nil)
				<-s.calls // the core waits with the connector
				wait := func() {}
				if tc.end == nil {
					time.Sleep(loginLife)
				} else {
					wait = tc.end(t, c, key)
				}
				user, err := br.GetUserByMXID(t.Context(), bridge.UserID)
				if err != nil {
					t.Fatal(err)
				}
				ul, err := user.NewLogin(t.Context(), &database.UserLogin{ID: "late"}, nil)
				if err != nil {
					t.Fatal(err)
				}
				s.replies <- reply{step: &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
					CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: ul.ID, UserLogin: ul}}}
				synctest.Wait()
				wait()
				gone := br.GetCachedUserLoginByID("late") == nil
				if out := ul.Client.(*remote).loggedOut.Load(); gone != tc.unlinked || out != map[bool]int32{true: 1}[tc.unlinked] {
					t.Errorf("the late login is gone: %t, logged out %d times; want gone %t", gone, out, tc.unlinked)
				}
				if tc.shown {
					if done := o.readShown(t); done.GetKind().GetComplete().GetAccountKey() != canon.FormatAccountKey("testnet", "late") {
						t.Errorf("the login whose time ran out shows %v; want it complete", done)
					}
				}
			})
		})
	}
}

// What the user gives and what the connector shows reach the screen and the connector, and nothing else: no log
// line and no error holds the password typed, the code shown, a cookie the web view sets or reads, or a connector's
// error text.
func TestALoginsSecretsReachNeitherTheLogNorAnError(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		s := newScript()
		c, stop := startLinking(t, log, func() bridgev2.LoginProcess { return s })
		defer stop()
		key := start(t, c)
		o := observe(c, key)
		s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeUserInput, StepID: "password",
			UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{
				{Type: bridgev2.LoginInputFieldTypePassword, ID: "password", Name: "Password"}}}}, nil)
		if !submit(t, c, key, o.readShown(t).Key, map[string]string{"password": sink.Sentinel}) {
			t.Fatal("the password was refused")
		}
		s.expectCall(t, "input", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "code",
			DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeCode,
				Data: sink.Sentinel}}, nil)
		if o.readShown(t).GetKind().GetDisplayAndWait().GetData() != sink.Sentinel {
			t.Fatal("the code did not reach the screen")
		}
		s.expectCall(t, "wait", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeCookies, StepID: "cookies",
			CookiesParams: &bridgev2.LoginCookiesParams{URL: "https://example.com/login",
				InitialCookies: []bridgev2.LoginCookie{{Name: "checkpoint", Value: sink.Sentinel}},
				Fields:         []bridgev2.LoginCookieField{{ID: "session"}}}}, nil)
		if !submit(t, c, key, o.readShown(t).Key, map[string]string{"session": sink.Sentinel}) {
			t.Fatal("the cookie was refused")
		}
		s.expectCall(t, "cookies", nil, fmt.Errorf("session %s refused: %w", sink.Sentinel, io.EOF))
		if o.readShown(t).GetKind().GetFailed().GetMessage() != failedNetwork {
			t.Errorf("the connector's error showed as %v; want the core's own message", o.readShown(t))
		}
		if _, err := c.CancelLogin(t.Context(), &corev1.CancelLoginRequest{LoginKey: key}); err != nil {
			t.Fatal(err)
		}
		sink.Clean(t, log, sink.FormatLine(slog.LevelWarn, "a login failed"))
	})
}
