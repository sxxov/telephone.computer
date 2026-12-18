package account

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"sync"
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
	"telephone.computer/core/harness/network"
	"telephone.computer/core/store"
	coredb "telephone.computer/core/store/gen"
	"telephone.computer/shared/canon"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/logging"
)

// remote is a linked account's client: it counts the times bridgev2 logs it out of the network.
type remote struct {
	bridgev2.NetworkAPI
	loggedOut atomic.Int32
}

func (r *remote) LogoutRemote(context.Context) { r.loggedOut.Add(1) }

// Disconnect has nothing to end: the client has no connection.
func (r *remote) Disconnect() {}

// flow is the test network's one link flow, as LinkFlows keys it.
const flow = "testnet/code"

// startLinking returns the account service over a bridge running a network whose one flow's links are each made by
// process, and what stops them. Its log goes to log.
func startLinking(t *testing.T, log io.Writer, process func() bridgev2.LoginProcess) (*Service, func()) {
	s, err := store.Open(t.Context(), filepath.Join(t.TempDir(), "core.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	testnet := &network.Connector{ID: "testnet", Flows: []bridgev2.LoginFlow{{ID: "code", Name: l10n.Unlocalized("Pairing code"),
		Description: l10n.Unlocalized("Type a code into the app")}}, Link: func(string) bridgev2.LoginProcess { return process() },
		Client: func(*bridgev2.UserLogin) bridgev2.NetworkAPI { return &remote{} }}
	db := network.Database.Open(t)
	built, err := bridge.Build(db, bridge.New(s, t.TempDir(), logging.New(io.Discard)), testnet,
		bridge.BuildConfig(), logging.New(io.Discard))
	if err != nil {
		t.Fatal(err)
	}
	br, err := network.Start(t.Context(), built, bridge.Stop, bridge.UserID)
	if err != nil {
		t.Fatal(err)
	}
	c := New(func() (*bridgev2.Bridge, *sql.DB, error) { return br.Bridge, db, nil },
		func() (*store.Store, error) { return s, nil }, func() map[string]string { return nil },
		func(context.Context, func(), bool) error {
			t.Error("a link restarted the bridge")
			return nil
		}, logging.New(log))
	return c, func() {
		c.Close()
		br.Stop()
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	}
}

// observer is an ObserveLink stream as an app applies it: its rows after each update, and how it ended.
type observer struct {
	mu      sync.Mutex
	rows    []*corev1.LinkStep
	updates int
	ended   chan error
}

func observeLink(c *Service, key string) *observer {
	o := &observer{ended: make(chan error, 1)}
	go func() {
		o.ended <- c.ObserveLink(context.Background(), &corev1.ObserveLinkRequest{LinkKey: key},
			func(update *corev1.ObserveLinkResponse) error {
				o.applyUpdate(update)
				return nil
			})
	}()
	return o
}

func (o *observer) applyUpdate(update *corev1.ObserveLinkResponse) {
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
			o.rows = slices.DeleteFunc(o.rows, func(r *corev1.LinkStep) bool { return r.Key == change.GetRemove().Key })
		case change.GetInsert() != nil:
			at := slices.IndexFunc(o.rows, func(r *corev1.LinkStep) bool { return r.Key == change.GetInsert().AfterKey })
			o.rows = slices.Insert(o.rows, at+1, update.GetRows()[change.GetInsert().Row])
		case change.GetUpdate() != nil:
			row := update.GetRows()[change.GetUpdate().Row]
			o.rows[slices.IndexFunc(o.rows, func(r *corev1.LinkStep) bool { return r.Key == row.Key })] = row
		}
	}
}

// readShown returns the one row the observer shows once every goroutine in the bubble waits, failing t unless it shows
// one.
func (o *observer) readShown(t *testing.T) *corev1.LinkStep {
	synctest.Wait()
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.rows) != 1 {
		t.Fatalf("the link's screen shows %d rows; want one", len(o.rows))
	}
	return o.rows[0]
}

// countUpdates counts once every goroutine in the bubble waits.
func (o *observer) countUpdates() int {
	synctest.Wait()
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.updates
}

// readEnding fails t unless the stream has ended.
func (o *observer) readEnding(t *testing.T) error {
	synctest.Wait()
	select {
	case err := <-o.ended:
		return err
	default:
		t.Fatal("ObserveLink goes on; want it ended")
		return nil
	}
}

func submitLinkStep(t *testing.T, c *Service, key, step string, values map[string]string) bool {
	var inputs []*corev1.LinkInput
	for _, id := range slices.Sorted(maps.Keys(values)) {
		inputs = append(inputs, &corev1.LinkInput{Id: id, Value: values[id]})
	}
	response, err := c.SubmitLinkStep(t.Context(), &corev1.SubmitLinkStepRequest{LinkKey: key, StepKey: step,
		Inputs: inputs})
	if err != nil {
		t.Fatal(err)
	}
	return response.GetAccepted() != nil
}

func startLink(t *testing.T, c *Service) string {
	started, err := c.StartLink(t.Context(), &corev1.StartLinkRequest{FlowKey: flow})
	if err != nil {
		t.Fatal(err)
	}
	return started.LinkKey
}

// startRelink starts a link on the test network's flow that relinks the account login names.
func startRelink(t *testing.T, c *Service, login networkid.UserLoginID) string {
	started, err := c.StartLink(t.Context(), &corev1.StartLinkRequest{FlowKey: flow,
		RelinkAccountKey: canon.FormatAccountKey("testnet", string(login))})
	if err != nil {
		t.Fatal(err)
	}
	return started.LinkKey
}

// relinkable is a login process that can start on an account it replaces, as mautrix-whatsapp's can: the call names
// the account.
type relinkable struct{ *script }

var _ bridgev2.LoginProcessWithOverride = relinkable{}

func (p relinkable) StartWithOverride(ctx context.Context, old *bridgev2.UserLogin) (*bridgev2.LoginStep, error) {
	return p.invoke(ctx, "relink "+string(old.ID), nil)
}

// addLogin links the account id on the service's bridge, as its connector would, and has it report state.
func addLogin(t *testing.T, c *Service, id networkid.UserLoginID, state status.BridgeState) {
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
}

// A relink starts only on an account the network signed out, whose last state asks the user to log in again, and
// only through a process that can start on the account it replaces. Any other fails with the core's own words before
// the connector is called, and its process is canceled: a key that names no account, an account still linked, one
// the network paused (a temporary ban, which keeps its device and asks for a restart), and a process that cannot
// relink.
func TestARelinkStartsOnlyOnAnAccountTheNetworkSignedOut(t *testing.T) {
	t.Parallel()
	signedOut := status.BridgeState{StateEvent: status.StateBadCredentials}
	relinks := func(s *script) bridgev2.LoginProcess { return relinkable{s} }
	for name, tc := range map[string]struct {
		state   *status.BridgeState // the account's last state; nil for no account
		process func(*script) bridgev2.LoginProcess
		want    string
	}{
		"no account": {process: relinks, want: failedRelinkGone},
		"still linked": {state: &status.BridgeState{StateEvent: status.StateConnected}, process: relinks,
			want: failedRelinkLinked},
		"temporarily banned": {state: &status.BridgeState{StateEvent: status.StateBadCredentials,
			UserAction: status.UserActionRestart}, process: relinks, want: failedRelinkPaused},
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
				o := observeLink(c, startRelink(t, c, "old"))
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

// A link asks for the user's input as bridgev2's connector gives its fields, and checks and cleans each value as
// bridgev2 does before the connector sees it: a value that fails stays on the step with its failure, and the
// connector gets only clean values. A submission for a step the link never showed, or a second one for the step the
// connector has, is refused.
func TestALinkAsksForInputAndChecksItFirst(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newScript()
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return s })
		defer stop()
		flows, err := c.LinkFlows(t.Context(), &corev1.LinkFlowsRequest{})
		if err != nil || len(flows.Flows) != 1 || flows.Flows[0].Key != flow || flows.Flows[0].NetworkName != "testnet" ||
			flows.Flows[0].Name != "Pairing code" || flows.Flows[0].Detail != "Type a code into the app" {
			t.Fatalf("LinkFlows: %v (%v); want the network's one flow", flows, err)
		}
		if _, err := c.StartLink(t.Context(), &corev1.StartLinkRequest{FlowKey: "testnet/qr"}); !errors.Is(err, errNoFlow) {
			t.Fatalf("StartLink of a flow no network lists: %v; want errNoFlow", err)
		}
		key := startLink(t, c)
		o := observeLink(c, key)
		s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeUserInput, StepID: "phone",
			Instructions: l10n.Unlocalized("Your number"), UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{
				{Type: bridgev2.LoginInputFieldTypePhoneNumber, ID: "phone_number", Name: l10n.Unlocalized("Phone number")},
				{Type: bridgev2.LoginInputFieldTypeSelect, ID: "region", Name: l10n.Unlocalized("Region"), Optional: true,
					Options: []bridgev2.LoginInputOption{{Value: "Asia"}, {Value: "Europe"}}},
			}}}, nil)
		asked := o.readShown(t)
		fields := asked.GetKind().GetUserInput().GetFields()
		if asked.Instructions != "Your number" || len(fields) != 2 ||
			fields[0].Type != corev1.LinkFieldType_LINK_FIELD_TYPE_PHONE_NUMBER ||
			fields[1].Type != corev1.LinkFieldType_LINK_FIELD_TYPE_SELECT || !fields[1].Optional ||
			len(fields[1].Options) != 2 || fields[1].Options[1].Value != "Europe" {
			t.Fatalf("the first step shows %v; want the number and the optional region", asked)
		}
		if submitLinkStep(t, c, key, "phone#0", map[string]string{"phone_number": "+60123"}) {
			t.Error("a submission for a step the link never showed was accepted")
		}
		if !submitLinkStep(t, c, key, asked.Key, map[string]string{"phone_number": "60 12-345 6789"}) {
			t.Fatal("a number without its country code was refused; want accepted, and shown its failure")
		}
		s.checkIdle(t)
		if failed := o.readShown(t); failed.Key != asked.Key || failed.Error == "" {
			t.Fatalf("after a number without its country code the screen shows %v; want the step and its error", failed)
		}
		if !submitLinkStep(t, c, key, asked.Key, map[string]string{"phone_number": "+60 12-345 6789"}) {
			t.Fatal("the number was refused")
		}
		if submitLinkStep(t, c, key, asked.Key, map[string]string{"phone_number": "+60123456789"}) {
			t.Error("a second submission of a step the connector has was accepted")
		}
		got := s.expectCall(t, "input", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
			CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: "account"}}, nil)
		if want := map[string]string{"phone_number": "+60123456789", "region": ""}; !maps.Equal(got.values, want) {
			t.Errorf("the connector got %v; want the cleaned number and no region", got.values)
		}
	})
}

// A link shows each code the connector gives as a new row while the core waits with the connector, refuses a
// submission to a step that asks for nothing, and ends with the linked account's key, without canceling the process.
// A screen that opens once the link is over sees its last row.
func TestALinkShowsEachCodeUntilItLinks(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newScript()
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return s })
		defer stop()
		key := startLink(t, c)
		o := observeLink(c, key)
		if o.countUpdates() != 0 {
			t.Fatalf("the screen had %d updates before the first step; want none", o.countUpdates())
		}
		s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "code",
			Instructions: l10n.Unlocalized("Type the code"), DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{
				Type: bridgev2.LoginDisplayTypeCode, Data: "ABCD-1234"}}, nil)
		first := o.readShown(t)
		if shows := first.GetKind().GetDisplayAndWait(); shows.GetDisplay() != corev1.LinkDisplay_LINK_DISPLAY_CODE ||
			shows.GetData() != "ABCD-1234" || first.Instructions != "Type the code" {
			t.Fatalf("the screen shows %v; want the code", first)
		}
		if submitLinkStep(t, c, key, first.Key, nil) {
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
			CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: "account"}}, nil)
		account := canon.FormatAccountKey("testnet", "account")
		if done := o.readShown(t); done.GetKind().GetComplete().GetAccountKey() != account {
			t.Fatalf("the link ended with %v; want it complete as the new account", done)
		}
		if err := o.readEnding(t); err != nil {
			t.Errorf("ObserveLink ended with %v; want nil after the last row", err)
		}
		late := observeLink(c, key)
		if done := late.readShown(t); done.GetKind().GetComplete().GetAccountKey() != account {
			t.Errorf("a screen opened late shows %v; want the complete row", done)
		}
		if err := late.readEnding(t); err != nil {
			t.Errorf("the late ObserveLink ended with %v; want nil", err)
		}
		if n := s.canceled.Load(); n != 0 {
			t.Errorf("the complete link was canceled %d times; want none", n)
		}
	})
}

// cancels bounds the links the race below runs, so the goroutine that drives each meets the accepted values and the
// cancel both ways around.
const cancels = 64

// A link canceled right after the core accepted its cookies hands the connector nothing: whichever the goroutine
// that drives it sees first, the values or the cancel, the process is canceled once, and the core never calls the
// connector for a step it no longer shows.
func TestACanceledLinkSubmitsNoAcceptedCookies(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var s *script
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return cookiesOnly{s} })
		defer stop()
		for range cancels {
			s = newScript()
			key := startLink(t, c)
			o := observeLink(c, key)
			s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeCookies, StepID: "cookies",
				CookiesParams: &bridgev2.LoginCookiesParams{URL: "https://example.com/sign-in",
					Fields: []bridgev2.LoginCookieField{{ID: "session"}}}}, nil)
			if !submitLinkStep(t, c, key, o.readShown(t).Key, map[string]string{"session": "s-value"}) {
				t.Fatal("the cookies were refused")
			}
			if _, err := c.CancelLink(t.Context(), &corev1.CancelLinkRequest{LinkKey: key}); err != nil {
				t.Fatal(err)
			}
			s.checkIdle(t)
			if n := s.canceled.Load(); n != 1 {
				t.Fatalf("the canceled link's process was canceled %d times; want once", n)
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
		key := startLink(t, c)
		o := observeLink(c, key)
		s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeCookies, StepID: "cookies",
			CookiesParams: &bridgev2.LoginCookiesParams{URL: "https://example.com/sign-in", UserAgent: "Agent/1",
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
		if cookies.GetUrl() != "https://example.com/sign-in" || cookies.GetUserAgent() != "Agent/1" ||
			cookies.GetExtractJs() != "Promise.resolve({})" || cookies.GetWaitForUrlPattern() != "/home$" ||
			!cookies.GetHidden() || len(cookies.GetInitialCookies()) != 1 ||
			cookies.GetInitialCookies()[0].GetValue() != "c1" || !cookies.GetInitialCookies()[0].GetHttpOnly() ||
			len(field) != 1 || field[0].GetId() != "session" || !field[0].GetRequired() || field[0].GetPattern() != "^s" ||
			len(field[0].GetSources()) != 2 ||
			field[0].GetSources()[1].GetType() != corev1.LinkCookieSourceType_LINK_COOKIE_SOURCE_TYPE_REQUEST_HEADER ||
			field[0].GetSources()[1].GetRequestUrlRegex() != "/api/" ||
			field[0].GetSources()[0].GetCookieDomain() != "example.com" {
			t.Fatalf("the cookies step shows %v; want bridgev2's params whole", cookies)
		}
		for _, read := range []map[string]string{{}, {"session": "x-value"}} {
			if !submitLinkStep(t, c, key, o.readShown(t).Key, read) {
				t.Fatalf("the cookies %v were refused; want accepted, and shown their failure", read)
			}
			s.checkIdle(t)
			if failure := o.readShown(t).Error; failure == "" || strings.Contains(failure, "x-value") {
				t.Errorf("the cookies %v show the failure %q; want the required field's, or its pattern's, without "+
					"the value", read, failure)
			}
		}
		if !submitLinkStep(t, c, key, o.readShown(t).Key, map[string]string{"session": "s-value"}) {
			t.Fatal("the cookies were refused")
		}
		got := s.expectCall(t, "cookies", nil, errors.New("the session expired"))
		if !maps.Equal(got.values, map[string]string{"session": "s-value"}) {
			t.Errorf("the connector got %v; want the session the web view read", got.values)
		}
		if failed := o.readShown(t).GetKind().GetFailed(); failed.GetMessage() != failedNetwork {
			t.Errorf("a connector's error ended the link with %v; want Failed", failed)
		}
	})
}

// A link ends, and its process is canceled once the connector's step returns, when the user cancels it, when its flow
// starts again, and when the core closes, which waits for it. Its screen's row goes, and its stream ends.
func TestALinkEndsWhenCanceledRestartedOrClosed(t *testing.T) {
	t.Parallel()
	for name, end := range map[string]func(t *testing.T, c *Service, key string){
		"canceled": func(t *testing.T, c *Service, key string) {
			if _, err := c.CancelLink(t.Context(), &corev1.CancelLinkRequest{LinkKey: key}); err != nil {
				t.Fatal(err)
			}
		},
		"restarted": func(t *testing.T, c *Service, _ string) { startLink(t, c) },
		"closed": func(t *testing.T, c *Service, _ string) {
			c.Close()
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
				key := startLink(t, c)
				o := observeLink(c, key)
				first.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "qr",
					DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeQR,
						Data: "qr-1"}}, nil)
				shown := o.readShown(t)
				<-first.calls // the core waits with the connector
				end(t, c, key)
				if err := o.readEnding(t); err != nil {
					t.Errorf("ObserveLink ended with %v; want nil", err)
				}
				o.mu.Lock()
				if len(o.rows) != 0 {
					t.Errorf("the ended link's screen shows %v; want no rows", o.rows)
				}
				o.mu.Unlock()
				if n := first.canceled.Load(); n != 1 {
					t.Errorf("the ended link's process was canceled %d times; want once", n)
				}
				if submitLinkStep(t, c, key, shown.Key, nil) {
					t.Error("a submission to the ended link was accepted")
				}
			})
		})
	}
}

// A link begun on a bridge the lifecycle unloaded meanwhile, to restart it, is refused and its process canceled, so the
// restart's Close, which ends only the runs it finds, never leaves one pairing on the bridge it stops.
func TestALinkBegunOnABridgeSinceUnloadedIsRefused(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newScript()
		c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess { return s })
		defer stop()
		load, loads := c.loadBridge, 0
		c.loadBridge = func() (*bridgev2.Bridge, *sql.DB, error) {
			if loads++; loads > 1 {
				return nil, nil, errors.New("the bridge is restarting")
			}
			return load()
		}
		if _, err := c.StartLink(t.Context(), &corev1.StartLinkRequest{FlowKey: flow}); !errors.Is(err, errBridgeRestarted) {
			t.Fatalf("a link begun as the bridge was unloaded answered %v; want errBridgeRestarted", err)
		}
		s.checkIdle(t)
		if canceled := s.canceled.Load(); canceled != 1 {
			t.Errorf("the refused link's process was canceled %d times; want once", canceled)
		}
	})
}

// The connector may link the account after the link ended, as a connector that finishes its last step regardless
// does. A link whose time ran out shows it complete, and the core's Close keeps it; one the user canceled, or whose
// flow they started again, is unlinked as Unlink unlinks an account, so canceling leaves nothing linked, and no chat
// the account wrote meanwhile. A relink the user canceled keeps the account it relinked, which was the user's, with its
// chats, before the relink began.
func TestAnAccountLinkedAfterItsLinkEndedIsKeptOnlyIfTheUserDidNotCancelIt(t *testing.T) {
	t.Parallel()
	cancel := func(t *testing.T, c *Service, key string) func() {
		if _, err := c.CancelLink(t.Context(), &corev1.CancelLinkRequest{LinkKey: key}); err != nil {
			t.Fatal(err)
		}
		return func() {}
	}
	for name, tc := range map[string]struct {
		end      func(t *testing.T, c *Service, key string) (wait func()) // nil lets the link's time run out
		relink   bool                                                     // the link relinks the signed-out account
		unlinked bool
		shown    bool
	}{
		"a relink canceled": {relink: true, end: cancel},
		"canceled":          {unlinked: true, end: cancel},
		"restarted": {unlinked: true, end: func(t *testing.T, c *Service, _ string) func() {
			startLink(t, c)
			return func() {}
		}},
		"too long": {shown: true}, // no end: the link's time runs out
		"closed": {end: func(t *testing.T, c *Service, _ string) func() {
			closed := make(chan struct{})
			go func() {
				c.Close()
				close(closed)
			}()
			synctest.Wait()
			return func() { <-closed }
		}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				s := newScript()
				s.deaf = true
				c, stop := startLinking(t, io.Discard, func() bridgev2.LoginProcess {
					if tc.relink {
						return relinkable{s}
					}
					return s
				})
				defer stop()
				br, _, err := c.loadBridge()
				if err != nil {
					t.Fatal(err)
				}
				var key, method string
				if tc.relink {
					addLogin(t, c, "late", status.BridgeState{StateEvent: status.StateBadCredentials})
					key, method = startRelink(t, c, "late"), "relink late"
				} else {
					key, method = startLink(t, c), "start"
				}
				o := observeLink(c, key)
				s.expectCall(t, method, &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "code",
					DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeCode,
						Data: "ABCD-1234"}}, nil)
				<-s.calls // the core waits with the connector
				wait := func() {}
				if tc.end == nil {
					time.Sleep(linkLife)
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
				st, err := c.loadStore()
				if err != nil {
					t.Fatal(err)
				}
				chat := canon.FormatChatKey("testnet", "late", "chat")
				if err := st.Write(t.Context(), func(q *coredb.Queries) error {
					account, err := q.ReadAccount(t.Context(), coredb.ReadAccountParams{Network: "testnet", LoginID: "late"})
					if err != nil {
						return err
					}
					_, err = q.UpsertChat(t.Context(), coredb.UpsertChatParams{Key: chat, AccountID: account,
						Capabilities: "{}"})
					return err
				}); err != nil {
					t.Fatal(err)
				}
				s.replies <- reply{step: &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, StepID: "done",
					CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: ul.ID, UserLogin: ul}}}
				synctest.Wait()
				wait()
				gone := br.GetCachedUserLoginByID("late") == nil
				if out := ul.Client.(*remote).loggedOut.Load(); gone != tc.unlinked || out != map[bool]int32{true: 1}[tc.unlinked] {
					t.Errorf("the late link is gone: %t, logged out %d times; want gone %t", gone, out, tc.unlinked)
				}
				err = st.Read(t.Context(), func(q *coredb.Queries) error {
					_, err := q.LoadChat(t.Context(), chat)
					return err
				})
				if erased := errors.Is(err, sql.ErrNoRows); erased != tc.unlinked || (err != nil && !erased) {
					t.Errorf("the late link's chat is erased: %t (%v); want %t", erased, err, tc.unlinked)
				}
				if tc.shown {
					done := o.readShown(t)
					if done.GetKind().GetComplete().GetAccountKey() != canon.FormatAccountKey("testnet", "late") {
						t.Errorf("the link whose time ran out shows %v; want it complete", done)
					}
				}
			})
		})
	}
}

// What the user gives and what the connector shows reach the screen and the connector, and nothing else: no log line
// and no error holds the password typed, the code shown, a cookie the web view sets or reads, or a connector's error
// text.
func TestALinksSecretsReachNeitherTheLogNorAnError(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		s := newScript()
		c, stop := startLinking(t, log, func() bridgev2.LoginProcess { return s })
		defer stop()
		key := startLink(t, c)
		o := observeLink(c, key)
		s.expectCall(t, "start", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeUserInput, StepID: "password",
			UserInputParams: &bridgev2.LoginUserInputParams{Fields: []bridgev2.LoginInputDataField{
				{Type: bridgev2.LoginInputFieldTypePassword, ID: "password", Name: l10n.Unlocalized("Password")}}}}, nil)
		if !submitLinkStep(t, c, key, o.readShown(t).Key, map[string]string{"password": sink.Sentinel}) {
			t.Fatal("the password was refused")
		}
		s.expectCall(t, "input", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, StepID: "code",
			DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: bridgev2.LoginDisplayTypeCode,
				Data: sink.Sentinel}}, nil)
		if o.readShown(t).GetKind().GetDisplayAndWait().GetData() != sink.Sentinel {
			t.Fatal("the code did not reach the screen")
		}
		s.expectCall(t, "wait", &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeCookies, StepID: "cookies",
			CookiesParams: &bridgev2.LoginCookiesParams{URL: "https://example.com/sign-in",
				InitialCookies: []bridgev2.LoginCookie{{Name: "checkpoint", Value: sink.Sentinel}},
				Fields:         []bridgev2.LoginCookieField{{ID: "session"}}}}, nil)
		if !submitLinkStep(t, c, key, o.readShown(t).Key, map[string]string{"session": sink.Sentinel}) {
			t.Fatal("the cookie was refused")
		}
		s.expectCall(t, "cookies", nil, fmt.Errorf("session %s refused: %w", sink.Sentinel, io.EOF))
		if o.readShown(t).GetKind().GetFailed().GetMessage() != failedNetwork {
			t.Errorf("the connector's error showed as %v; want the core's own message", o.readShown(t))
		}
		if _, err := c.CancelLink(t.Context(), &corev1.CancelLinkRequest{LinkKey: key}); err != nil {
			t.Fatal(err)
		}
		sink.Clean(t, log, sink.FormatLine(slog.LevelWarn, "a link failed"))
	})
}
