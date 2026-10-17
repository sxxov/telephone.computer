package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"go.mau.fi/mautrix-meta/pkg/messagix/cookies"
	"go.mau.fi/mautrix-meta/pkg/messagix/loginerrors"
	"go.mau.fi/mautrix-meta/pkg/messagix/types"
	"maunium.net/go/mautrix/bridgev2"

	"telephone.computer/connector-runtime/localmatrix"
)

// The Instagram and Messenger sign-in on the provider's own page (NU-13). The
// pinned connectors' own cookie flows run for real up to their first step;
// the last step, which would call Meta, is a stand-in that records the
// cookies it was given and links an account the way the connector does.

func cookieNames(names []cookies.MetaCookieName) []string {
	out := make([]string, len(names))
	for index, name := range names {
		out[index] = string(name)
	}
	return out
}

// firstCookieStep is the pinned connector's own first step of a network's cookie sign-in.
func firstCookieStep(t *testing.T, network string) *bridgev2.LoginStep {
	t.Helper()
	runtime, _ := openMetaRuntime(t, network)
	owner, err := runtime.bridge.GetUserByMXID(context.Background(), localmatrix.OwnerID)
	if err != nil {
		t.Fatal(err)
	}
	flow, _ := metaWebFlowOf(network)
	process, err := runtime.bridge.Network.CreateLogin(context.Background(), owner, flow.flowID)
	if err != nil {
		t.Fatalf("%s flow %q: %v", network, flow.flowID, err)
	}
	step, err := process.Start(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return step
}

func TestThePinnedConnectorsOfferTheCookieFlowsTheAppUses(t *testing.T) {
	wanted := map[string]string{"instagram": "instagram", "facebook_messenger": "messenger"}
	for network, flowID := range wanted {
		t.Run(network, func(t *testing.T) {
			runtime, _ := openMetaRuntime(t, network)
			offered := []string{}
			for _, flow := range runtime.bridge.Network.GetLoginFlows() {
				offered = append(offered, flow.ID)
			}
			if !slices.Contains(offered, flowID) {
				t.Fatalf("flows offered %v lack %q", offered, flowID)
			}
			if flow, _ := metaWebFlowOf(network); flow.flowID != flowID {
				t.Fatalf("reviewed flow %q, want %q", flow.flowID, flowID)
			}
		})
	}
}

func TestTheReviewedCookiesAreThePinnedOnesAndRequiredMeansWhatTheConnectorRequires(t *testing.T) {
	instagram, _ := metaWebFlowOf("instagram")
	messenger, _ := metaWebFlowOf("facebook_messenger")
	if !slices.Equal(instagram.required, cookieNames(cookies.IGRequiredCookies)) ||
		!slices.Equal(instagram.optional, cookieNames(cookies.IGOptionalCookies)) ||
		!slices.Equal(messenger.required, cookieNames(cookies.FBRequiredCookies)) || len(messenger.optional) != 0 {
		t.Fatalf("reviewed cookies differ from the pin: %+v %+v", instagram, messenger)
	}
	// The required names are exactly what the connector's own check wants.
	for _, check := range []struct {
		flow     metaWebFlow
		platform types.Platform
	}{{instagram, types.Instagram}, {messenger, types.Messenger}} {
		held := map[cookies.MetaCookieName]string{}
		for _, name := range check.flow.required {
			held[cookies.MetaCookieName(name)] = "value"
		}
		jar := &cookies.Cookies{Platform: check.platform}
		jar.UpdateValues(held)
		if missing := jar.GetMissingCookieNames(); len(missing) != 0 {
			t.Fatalf("%s: the connector still misses %v", check.flow.flowID, missing)
		}
		delete(held, cookies.MetaCookieName(check.flow.required[0]))
		jar = &cookies.Cookies{Platform: check.platform}
		jar.UpdateValues(held)
		if len(jar.GetMissingCookieNames()) != 1 {
			t.Fatalf("%s: dropping %s was not noticed", check.flow.flowID, check.flow.required[0])
		}
	}
}

func TestTheWebStepIsThePinnedPageAndItsFinishPatternIsPortable(t *testing.T) {
	cases := []struct {
		network, page, agent string
		domains              []string
		finished, signingIn  []string
	}{
		{
			network: "instagram", page: "https://www.instagram.com/accounts/login/",
			domains:   []string{"instagram.com", "facebook.com"},
			finished:  []string{"https://www.instagram.com/", "https://www.instagram.com/?next=%2F", "https://www.instagram.com/direct/inbox/", "https://www.instagram.com/direct/t/1234/"},
			signingIn: []string{"https://www.instagram.com/accounts/login/", "https://www.instagram.com/accounts/login/two_factor", "https://www.facebook.com/", "https://www.instagram.com.evil.test/"},
		},
		{
			network: "facebook_messenger", page: "https://www.messenger.com/?no_redirect=true",
			agent:     "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/",
			domains:   []string{"messenger.com", "facebook.com"},
			finished:  []string{"https://www.messenger.com/", "https://www.messenger.com/t/1234/", "https://www.messenger.com/e2ee/t/1234", "https://www.messenger.com/?x=1"},
			signingIn: []string{"https://www.messenger.com/login/", "https://www.facebook.com/login/", "https://www.messenger.com.evil.test/"},
		},
	}
	for _, check := range cases {
		t.Run(check.network, func(t *testing.T) {
			projected, err := projectWebStep(check.network, firstCookieStep(t, check.network))
			if err != nil || projected.Status != "web_login_required" || projected.Web == nil {
				t.Fatalf("projection = %+v, %v", projected, err)
			}
			web := projected.Web
			if web.Url != check.page || !slices.Equal(web.Domains, check.domains) {
				t.Fatalf("page = %+v", web)
			}
			if check.agent == "" && web.UserAgent != nil || check.agent != "" && (web.UserAgent == nil || !strings.HasPrefix(*web.UserAgent, check.agent)) {
				t.Fatalf("browser identity = %v", web.UserAgent)
			}
			pattern := regexp.MustCompile(web.FinishedPattern)
			for _, address := range check.finished {
				if !pattern.MatchString(address) {
					t.Errorf("%s is the signed-in page but does not finish", address)
				}
			}
			for _, address := range check.signingIn {
				if pattern.MatchString(address) {
					t.Errorf("%s finished the sign-in", address)
				}
			}
			// The same text is read as a JavaScript pattern by the app: nothing Go-only.
			if inlineGroupSyntax.MatchString(web.FinishedPattern) || !strings.HasPrefix(web.FinishedPattern, "^https://") {
				t.Errorf("pattern %q is not portable", web.FinishedPattern)
			}
		})
	}
}

func TestAStepThatDiffersFromTheReviewedOneIsNotShown(t *testing.T) {
	mutations := map[string]func(step *bridgev2.LoginStep){
		"another page":      func(step *bridgev2.LoginStep) { step.CookiesParams.URL = "https://evil.test/accounts/login/" },
		"a script to run":   func(step *bridgev2.LoginStep) { step.CookiesParams.ExtractJS = "document.cookie" },
		"a hidden window":   func(step *bridgev2.LoginStep) { step.CookiesParams.Hidden = true },
		"no finish pattern": func(step *bridgev2.LoginStep) { step.CookiesParams.WaitForURLPattern = "" },
		"a pattern with flag": func(step *bridgev2.LoginStep) {
			step.CookiesParams.WaitForURLPattern = "^https://(?i)www\\.instagram\\.com/"
		},
		"a pattern off https": func(step *bridgev2.LoginStep) {
			step.CookiesParams.WaitForURLPattern = "^http://www\\.instagram\\.com/"
		},
		"a long pattern": func(step *bridgev2.LoginStep) {
			step.CookiesParams.WaitForURLPattern = "^https://" + strings.Repeat("a", maxWebPattern)
		},
		"an extra cookie": func(step *bridgev2.LoginStep) {
			step.CookiesParams.Fields = append(step.CookiesParams.Fields, bridgev2.LoginCookieField{ID: "fr", Sources: []bridgev2.LoginCookieFieldSource{{Type: bridgev2.LoginCookieTypeCookie, Name: "fr", CookieDomain: "instagram.com"}}})
		},
		"a missing cookie": func(step *bridgev2.LoginStep) {
			step.CookiesParams.Fields = step.CookiesParams.Fields[1:]
		},
		"an optional cookie made required": func(step *bridgev2.LoginStep) {
			for index := range step.CookiesParams.Fields {
				step.CookiesParams.Fields[index].Required = true
			}
		},
		"a cookie of another domain": func(step *bridgev2.LoginStep) {
			step.CookiesParams.Fields[0].Sources[0].CookieDomain = "evil.test"
		},
		"a header as the source": func(step *bridgev2.LoginStep) {
			step.CookiesParams.Fields[0].Sources[0].Type = bridgev2.LoginCookieTypeRequestHeader
		},
		"another step kind": func(step *bridgev2.LoginStep) { step.Type = bridgev2.LoginStepTypeUserInput },
		"another step id":   func(step *bridgev2.LoginStep) { step.StepID = "fi.mau.meta.other" },
		"a complete step":   func(step *bridgev2.LoginStep) { step.CompleteParams = &bridgev2.LoginCompleteParams{} },
		"a long identity": func(step *bridgev2.LoginStep) {
			step.CookiesParams.UserAgent = strings.Repeat("a", maxWebAgent+1)
		},
		"an identity with a line break": func(step *bridgev2.LoginStep) { step.CookiesParams.UserAgent = "a\nb" },
	}
	for name, mutate := range mutations {
		t.Run(name, func(t *testing.T) {
			step := firstCookieStep(t, "instagram")
			mutate(step)
			if _, err := projectWebStep("instagram", step); err == nil {
				t.Fatal("the step was shown")
			}
		})
	}
	if _, err := projectWebStep("instagram", firstCookieStep(t, "facebook_messenger")); err == nil {
		t.Fatal("Messenger's page was shown for Instagram")
	}
	if _, err := projectWebStep("whatsapp", firstCookieStep(t, "instagram")); err == nil {
		t.Fatal("a network with no reviewed flow was shown a page")
	}
	if _, err := projectWebStep("instagram", nil); err == nil {
		t.Fatal("no step was shown")
	}
}

// windowJar stands in for Swift's or Kotlin's cookie jar of the sign-in window.
// It answers with everything it holds, as a careless platform side might, so
// the filter on this side is what the tests see.
type windowJar struct {
	mu      sync.Mutex
	held    map[string]string
	pages   []string
	asked   []string
	clears  int
	readErr error
	clrErr  error
}

func (jar *windowJar) ReadCookies(pageURL, names string) (string, error) {
	jar.mu.Lock()
	defer jar.mu.Unlock()
	jar.pages, jar.asked = append(jar.pages, pageURL), append(jar.asked, names)
	if jar.readErr != nil {
		return "", jar.readErr
	}
	encoded, err := json.Marshal(jar.held)
	return string(encoded), err
}

func (jar *windowJar) ClearCookies() error {
	jar.mu.Lock()
	defer jar.mu.Unlock()
	jar.clears++
	return jar.clrErr
}

func (jar *windowJar) set(held map[string]string, readErr error) {
	jar.mu.Lock()
	jar.held, jar.readErr = held, readErr
	jar.mu.Unlock()
}

func (jar *windowJar) clearCount() int {
	jar.mu.Lock()
	defer jar.mu.Unlock()
	return jar.clears
}

// signedIn is a window that holds a finished sign-in, with the page's other cookies too.
func signedIn(flow metaWebFlow) map[string]string {
	held := map[string]string{"unrelated": "must-not-travel", "fr": "must-not-travel-either"}
	for _, name := range flow.required {
		held[name] = "secret-" + name
	}
	return held
}

// cookieSignIn stands in for the connector's last step. It records the
// cookies it is given, then links an account the way the connector does.
type cookieSignIn struct {
	bridgev2.LoginProcessCookies
	t       *testing.T
	runtime *Runtime
	source  metaSource
	gate    chan struct{}
	err     error

	mu       sync.Mutex
	received []map[string]string
	// names are the cookie names each submission held when it was made.
	names [][]string
}

func (process *cookieSignIn) SubmitCookies(_ context.Context, submitted map[string]string) (*bridgev2.LoginStep, error) {
	process.mu.Lock()
	process.received = append(process.received, submitted)
	held := make([]string, 0, len(submitted))
	for name := range submitted {
		held = append(held, name)
	}
	slices.Sort(held)
	process.names = append(process.names, held)
	process.mu.Unlock()
	if process.gate != nil {
		<-process.gate
	}
	if process.err != nil {
		return nil, process.err
	}
	login := linkMetaLogin(process.t, process.runtime, process.source, metaSelf)
	return &bridgev2.LoginStep{
		Type: bridgev2.LoginStepTypeComplete, StepID: "fi.mau.meta.complete",
		CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: login.ID, UserLogin: login},
	}, nil
}

func (process *cookieSignIn) submissions() (received []map[string]string, names [][]string) {
	process.mu.Lock()
	defer process.mu.Unlock()
	return slices.Clone(process.received), slices.Clone(process.names)
}

// standInNetwork is the pinned connector with its cookie flow's last step replaced.
type standInNetwork struct {
	bridgev2.NetworkConnector
	process *cookieSignIn
}

func (network *standInNetwork) CreateLogin(ctx context.Context, user *bridgev2.User, flowID string) (bridgev2.LoginProcess, error) {
	real, err := network.NetworkConnector.CreateLogin(ctx, user, flowID)
	if err != nil {
		return nil, err
	}
	network.process.LoginProcessCookies = real.(bridgev2.LoginProcessCookies)
	return network.process, nil
}

type signInRig struct {
	runtime *Runtime
	sink    *metaEventSink
	jar     *windowJar
	process *cookieSignIn
	flow    metaWebFlow
}

func newSignInRig(t *testing.T, source metaSource) *signInRig {
	t.Helper()
	runtime, _ := openMetaRuntime(t, source.network)
	sink := &metaEventSink{steps: make(chan string, 64)}
	runtime.SetLocalChangeSink(sink)
	flow, _ := metaWebFlowOf(source.network)
	jar := &windowJar{held: signedIn(flow)}
	runtime.SetCookieSource(jar)
	process := &cookieSignIn{t: t, runtime: runtime, source: source}
	runtime.bridge.Network = &standInNetwork{NetworkConnector: runtime.bridge.Network, process: process}
	return &signInRig{runtime: runtime, sink: sink, jar: jar, process: process, flow: flow}
}

// start begins a sign-in and returns the provider's page step.
func (rig *signInRig) start(t *testing.T) metaLoginStep {
	t.Helper()
	started, err := callMeta(t, rig.runtime, "startMetaLogin", map[string]any{})
	if err != nil || started.Status != "starting" {
		t.Fatalf("start = %+v, %v", started, err)
	}
	return awaitMetaStep(t, rig.runtime, rig.sink, started.AttemptID, "web_login_required")
}

func (rig *signInRig) finish(t *testing.T, step metaLoginStep, token string) (metaLoginStep, error) {
	t.Helper()
	return callMeta(t, rig.runtime, "submitMetaLoginStep", map[string]any{"attemptId": step.AttemptID, "stepToken": token})
}

var metaSignInSources = []metaSource{
	{network: "instagram", platform: types.Instagram},
	{network: "facebook_messenger", platform: types.Messenger},
}

// captureStderr returns what the runtime logs while fn runs.
func captureStderr(t *testing.T, fn func()) string {
	t.Helper()
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	previous := os.Stderr
	os.Stderr = writer
	done := make(chan string)
	go func() {
		text, _ := io.ReadAll(reader)
		done <- string(text)
	}()
	defer func() { os.Stderr = previous }()
	fn()
	os.Stderr = previous
	_ = writer.Close()
	return <-done
}

func TestTheProvidersPageSignsInWithTheWindowsCookiesAndNothingElseTravels(t *testing.T) {
	for _, source := range metaSignInSources {
		t.Run(source.network, func(t *testing.T) {
			rig := newSignInRig(t, source)
			var seen []string
			logs := captureStderr(t, func() {
				shown := rig.start(t)
				if shown.Web == nil || shown.Web.Url != rig.flow.page || shown.StepToken == nil || shown.Notice != nil {
					t.Fatalf("shown = %+v", shown)
				}
				// The window was emptied before the page was shown, so no earlier sign-in is in it.
				if rig.jar.clearCount() != 1 {
					t.Fatalf("window cleared %d times before the page, want 1", rig.jar.clearCount())
				}
				finished, err := rig.finish(t, shown, *shown.StepToken)
				if err != nil || finished.Status != "starting" || finished.Web != nil || finished.StepToken != nil {
					t.Fatalf("finish = %+v, %v", finished, err)
				}
				done := awaitMetaStep(t, rig.runtime, rig.sink, shown.AttemptID, "linked")
				if done.AccountID == nil || *done.AccountID != metaSelf {
					t.Fatalf("linked = %+v", done)
				}
				for _, step := range []metaLoginStep{shown, finished, done} {
					encoded, _ := json.Marshal(step)
					seen = append(seen, string(encoded))
				}
			})
			received, names := rig.process.submissions()
			if len(received) != 1 {
				t.Fatalf("the connector was given %d cookie sets", len(received))
			}
			// Only the reviewed names were asked for and handed on, though the jar answered with more.
			want := slices.Clone(rig.flow.required)
			slices.Sort(want)
			if !slices.Equal(names[0], want) {
				t.Fatalf("the connector was given %v, want %v", names[0], want)
			}
			if len(rig.jar.asked) != 1 || rig.jar.asked[0] != strings.Join(rig.flow.names(), ",") || rig.jar.pages[0] != rig.flow.page {
				t.Fatalf("the jar was asked %v for %v", rig.jar.asked, rig.jar.pages)
			}
			// The map the connector got is emptied after use: nothing keeps the cookies.
			if len(received[0]) != 0 {
				t.Fatalf("the cookie map was kept: %d entries", len(received[0]))
			}
			// The window is emptied again when the attempt ends.
			if rig.jar.clearCount() != 2 {
				t.Fatalf("window cleared %d times, want 2", rig.jar.clearCount())
			}
			for _, text := range append(seen, logs) {
				for _, secret := range []string{"secret-", "must-not-travel", "unrelated"} {
					if strings.Contains(text, secret) {
						t.Fatalf("a cookie value or name reached %q", text)
					}
				}
			}
			if !strings.Contains(logs, "meta_login.window") || !strings.Contains(logs, "captured") {
				t.Fatalf("the boundary was not logged: %q", logs)
			}
		})
	}
}

func TestOnlyTheReviewedCookiesAreKeptAndEachIsBounded(t *testing.T) {
	flow, _ := metaWebFlowOf("instagram")
	jar := &windowJar{held: map[string]string{"sessionid": "a", "csrftoken": "b", "ds_user_id": "c", "mid": "d", "other": "e"}}
	kept, complete, err := readWebCookies(jar, flow)
	if err != nil || !complete || len(kept) != 4 || kept["other"] != "" {
		t.Fatalf("kept = %v, %v, %v", kept, complete, err)
	}
	jar.set(map[string]string{"sessionid": "a", "csrftoken": "b"}, nil)
	if kept, complete, err = readWebCookies(jar, flow); err != nil || complete || len(kept) != 2 {
		t.Fatalf("an unfinished sign-in = %v, %v, %v", kept, complete, err)
	}
	jar.set(map[string]string{"sessionid": strings.Repeat("x", maxWebCookieValue+1)}, nil)
	if _, _, err = readWebCookies(jar, flow); err == nil {
		t.Fatal("a cookie longer than the bound was accepted")
	}
	jar.set(map[string]string{"sessionid": strings.Repeat("x", maxWebCookieReply)}, nil)
	if _, _, err = readWebCookies(jar, flow); err == nil {
		t.Fatal("an oversized reply was accepted")
	}
	for _, reply := range []string{"not json", `{"sessionid": 7}`, `["sessionid"]`} {
		if _, _, err = readWebCookies(rawJar(reply), flow); err == nil {
			t.Fatalf("the reply %q was accepted", reply)
		}
	}
	jar.set(nil, errors.New("web view gone, sessionid=secret"))
	if _, _, err = readWebCookies(jar, flow); err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatalf("a read failure answered %v", err)
	}
}

// rawJar answers every read with the same text.
type rawJar string

func (jar rawJar) ReadCookies(_, _ string) (string, error) { return string(jar), nil }
func (jar rawJar) ClearCookies() error                     { return nil }

func TestFinishingBeforeTheWindowHoldsTheSignInKeepsTheStepAndGivesNothingToTheConnector(t *testing.T) {
	for _, source := range metaSignInSources {
		t.Run(source.network, func(t *testing.T) {
			rig := newSignInRig(t, source)
			rig.jar.set(map[string]string{"datr": "x", "csrftoken": "y", "unrelated": "z"}, nil)
			shown := rig.start(t)
			again, err := rig.finish(t, shown, *shown.StepToken)
			if err != nil || again.Status != "web_login_required" || again.Notice == nil || *again.Notice != "not_signed_in" ||
				again.StepToken == nil || *again.StepToken != *shown.StepToken || again.Web == nil {
				t.Fatalf("early finish = %+v, %v", again, err)
			}
			if received, _ := rig.process.submissions(); len(received) != 0 {
				t.Fatalf("the connector was given cookies before the sign-in: %v", received)
			}
			// The notice is not kept: reading the step again shows the page as before.
			read, err := callMeta(t, rig.runtime, "readMetaLoginStep", map[string]any{"attemptId": shown.AttemptID})
			if err != nil || read.Notice != nil || read.Status != "web_login_required" {
				t.Fatalf("read = %+v, %v", read, err)
			}
			// Signing in, and finishing again with the same token, goes on.
			rig.jar.set(signedIn(rig.flow), nil)
			if finished, err := rig.finish(t, shown, *shown.StepToken); err != nil || finished.Status != "starting" {
				t.Fatalf("finish = %+v, %v", finished, err)
			}
			awaitMetaStep(t, rig.runtime, rig.sink, shown.AttemptID, "linked")
		})
	}
}

func TestAFinishIsFencedByTheStepTokenAndOnlyOnceAndAReadFailureLeavesTheStep(t *testing.T) {
	rig := newSignInRig(t, metaSignInSources[0])
	rig.process.gate = make(chan struct{})
	shown := rig.start(t)
	if _, err := rig.finish(t, shown, "stale"); err == nil {
		t.Fatal("a stale step token was accepted")
	}
	if _, err := callMeta(t, rig.runtime, "submitMetaLoginStep", map[string]any{"attemptId": "other-attempt", "stepToken": *shown.StepToken}); err == nil {
		t.Fatal("another attempt was accepted")
	}
	rig.jar.set(signedIn(rig.flow), errors.New("the web view is gone"))
	if _, err := rig.finish(t, shown, *shown.StepToken); err == nil || strings.Contains(err.Error(), "web view is gone") {
		t.Fatalf("a read failure answered %v", err)
	}
	read, err := callMeta(t, rig.runtime, "readMetaLoginStep", map[string]any{"attemptId": shown.AttemptID})
	if err != nil || read.Status != "web_login_required" || read.StepToken == nil || *read.StepToken != *shown.StepToken {
		t.Fatalf("after a failed read = %+v, %v", read, err)
	}
	rig.jar.set(signedIn(rig.flow), nil)
	if _, err := rig.finish(t, shown, *shown.StepToken); err != nil {
		t.Fatal(err)
	}
	if _, err := rig.finish(t, shown, *shown.StepToken); err == nil {
		t.Fatal("the same step was finished twice")
	}
	close(rig.process.gate)
	awaitMetaStep(t, rig.runtime, rig.sink, shown.AttemptID, "linked")
	if received, _ := rig.process.submissions(); len(received) != 1 {
		t.Fatalf("the connector was given %d cookie sets", len(received))
	}
}

func TestEachRefusalOfTheSourceEndsTheAttemptWithItsCodeAndEmptiesTheWindow(t *testing.T) {
	cases := []struct {
		name string
		err  error
		code string
	}{
		{"checkpoint", loginerrors.Checkpoint, "checkpoint"},
		{"challenge", loginerrors.Challenge, "checkpoint"},
		{"consent", loginerrors.Consent, "checkpoint"},
		{"suspended", loginerrors.AccountSuspended, "checkpoint"},
		{"wrapped checkpoint", fmt.Errorf("%w: %w", loginerrors.Unknown, loginerrors.Checkpoint), "checkpoint"},
		{"rate limited", loginerrors.RateLimited, "rate_limited"},
		{"too many requests", bridgev2.RespError{StatusCode: 429}, "rate_limited"},
		{"logged out at once", loginerrors.TokenInvalidated, "source_login_failed"},
		{"missing cookies", loginerrors.MissingCookies, "source_login_failed"},
		{"anything else", errors.New("connection reset by peer, cookie sessionid=secret-sessionid"), "source_login_failed"},
	}
	for _, check := range cases {
		t.Run(check.name, func(t *testing.T) {
			rig := newSignInRig(t, metaSignInSources[0])
			rig.process.err = check.err
			shown := rig.start(t)
			var ended metaLoginStep
			logs := captureStderr(t, func() {
				if _, err := rig.finish(t, shown, *shown.StepToken); err != nil {
					t.Fatal(err)
				}
				ended = awaitMetaStep(t, rig.runtime, rig.sink, shown.AttemptID, "failed")
			})
			if ended.Code == nil || *ended.Code != check.code || ended.AccountID != nil {
				t.Fatalf("ended = %+v", ended)
			}
			encoded, _ := json.Marshal(ended)
			if strings.Contains(string(encoded)+logs, "secret-") {
				t.Fatal("the source's error text reached the app or a log")
			}
			if rig.jar.clearCount() != 2 {
				t.Fatalf("window cleared %d times, want 2", rig.jar.clearCount())
			}
			// A failed attempt can be followed by a new one.
			if again, err := callMeta(t, rig.runtime, "startMetaLogin", map[string]any{}); err != nil || again.Status != "starting" {
				t.Fatalf("restart = %+v, %v", again, err)
			}
		})
	}
}

func TestLeavingThePageCancelsTheAttemptAndEmptiesTheWindow(t *testing.T) {
	rig := newSignInRig(t, metaSignInSources[1])
	shown := rig.start(t)
	cancelled, err := callMeta(t, rig.runtime, "cancelMetaLogin", map[string]any{"attemptId": shown.AttemptID})
	if err != nil || cancelled.Status != "cancelling" {
		t.Fatalf("cancel = %+v, %v", cancelled, err)
	}
	awaitMetaStep(t, rig.runtime, rig.sink, shown.AttemptID, "cancelled")
	if received, _ := rig.process.submissions(); len(received) != 0 {
		t.Fatalf("a cancelled sign-in gave the connector cookies: %v", received)
	}
	if rig.jar.clearCount() != 2 {
		t.Fatalf("window cleared %d times, want 2", rig.jar.clearCount())
	}
	if _, err := rig.finish(t, shown, *shown.StepToken); err == nil {
		t.Fatal("a cancelled step was finished")
	}
}

func TestAnAttemptThatCannotUseTheWindowFailsInsteadOfWaiting(t *testing.T) {
	t.Run("no window on this phone", func(t *testing.T) {
		rig := newSignInRig(t, metaSignInSources[0])
		rig.runtime.SetCookieSource(nil)
		started, err := callMeta(t, rig.runtime, "startMetaLogin", map[string]any{})
		if err != nil {
			t.Fatal(err)
		}
		ended := awaitMetaStep(t, rig.runtime, rig.sink, started.AttemptID, "failed")
		if ended.Code == nil || *ended.Code != "unsupported_auth_step" {
			t.Fatalf("ended = %+v", ended)
		}
	})
	t.Run("the window cannot be emptied", func(t *testing.T) {
		rig := newSignInRig(t, metaSignInSources[0])
		rig.jar.clrErr = errors.New("busy")
		started, err := callMeta(t, rig.runtime, "startMetaLogin", map[string]any{})
		if err != nil {
			t.Fatal(err)
		}
		ended := awaitMetaStep(t, rig.runtime, rig.sink, started.AttemptID, "failed")
		if ended.Code == nil || *ended.Code != "source_login_failed" || ended.Web != nil {
			t.Fatalf("ended = %+v", ended)
		}
	})
	t.Run("a runtime of another network", func(t *testing.T) {
		runtime, _ := openMetaRuntime(t, "whatsapp")
		if _, err := callMeta(t, runtime, "startMetaLogin", map[string]any{}); err == nil {
			t.Fatal("WhatsApp started a Meta sign-in")
		}
	})
}

func TestOneSignInAtATimeAndAnAccountAlreadyLinkedIsNotLinkedAgain(t *testing.T) {
	rig := newSignInRig(t, metaSignInSources[0])
	shown := rig.start(t)
	if _, err := callMeta(t, rig.runtime, "startMetaLogin", map[string]any{}); err == nil {
		t.Fatal("a second sign-in started beside the first")
	}
	if _, err := callMeta(t, rig.runtime, "cancelMetaLogin", map[string]any{"attemptId": shown.AttemptID}); err != nil {
		t.Fatal(err)
	}
	awaitMetaStep(t, rig.runtime, rig.sink, shown.AttemptID, "cancelled")
	linkMetaLogin(t, rig.runtime, metaSignInSources[0], metaSelf)
	if _, err := callMeta(t, rig.runtime, "startMetaLogin", map[string]any{}); err == nil {
		t.Fatal("a sign-in started with an account linked")
	}
}

// metaEventSink records the Meta step events the native module would emit.
type metaEventSink struct{ steps chan string }

func (sink *metaEventSink) OnLocalChange(network, connectionID, generation string) {}

func (sink *metaEventSink) OnNativeEvent(name, payload string) {
	if name == "onMetaLoginStep" {
		sink.steps <- payload
	}
}

func callMeta(t *testing.T, runtime *Runtime, method string, request map[string]any) (metaLoginStep, error) {
	t.Helper()
	request["network"], request["connectionId"], request["generation"] = runtime.network, runtime.connectionID, runtime.generation
	encoded, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	answer, err := runtime.Call(method, string(encoded))
	if err != nil {
		return metaLoginStep{}, err
	}
	var step metaLoginStep
	if err := json.Unmarshal([]byte(answer), &step); err != nil {
		t.Fatal(err)
	}
	return step, nil
}

// awaitMetaStep reads the attempt's step after each step event until want.
func awaitMetaStep(t *testing.T, runtime *Runtime, sink *metaEventSink, attemptID, want string) metaLoginStep {
	t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		step, err := callMeta(t, runtime, "readMetaLoginStep", map[string]any{"attemptId": attemptID})
		if err != nil {
			t.Fatal(err)
		}
		if step.Status == want {
			return step
		}
		select {
		case payload := <-sink.steps:
			if !strings.Contains(payload, attemptID) {
				t.Fatalf("step event for another attempt: %s", payload)
			}
		case <-timeout:
			t.Fatalf("no %s step; last %+v", want, step)
		}
	}
}
