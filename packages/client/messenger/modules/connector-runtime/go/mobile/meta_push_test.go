package mobile

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
	"go.mau.fi/mautrix-meta/pkg/messagix/types"
	"go.mau.fi/mautrix-meta/pkg/messagix/useragent"
	"go.mau.fi/mautrix-meta/pkg/metaid"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/status"

	"telephone.computer/connector-runtime/localmatrix"
	"telephone.computer/connector-runtime/notify"
)

// Instagram and Messenger push (M9). The tests use mautrix-meta's own
// connectors and login types, so they notice if an upgrade drops web push.
// What they cannot reach is the source: registering with Meta's servers, and
// Meta posting a push, need a real account (the milestone's check). A stand-in
// client records the endpoint it is given, and the bridge states mautrix-meta
// sends (login.BridgeState.Send, as its clients do) stand for a connection.

const relayEndpoint = "https://relay.example.test/push/A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v"

var metaPushSources = []metaSource{
	{network: "instagram", platform: types.Instagram},
	// The app signs Messenger in on messenger.com's own page, with the connector's cookie flow ("messenger", NU-13).
	{network: "facebook_messenger", platform: types.Messenger},
}

// pushRecorder stands in for the source's push registration.
type pushRecorder struct {
	mu        sync.Mutex
	endpoints chan string
	err       error
}

func (recorder *pushRecorder) fail(err error) {
	recorder.mu.Lock()
	recorder.err = err
	recorder.mu.Unlock()
}

func (recorder *pushRecorder) register(pushType bridgev2.PushType, endpoint string) error {
	recorder.mu.Lock()
	err := recorder.err
	recorder.mu.Unlock()
	if err != nil {
		return err
	}
	if pushType != bridgev2.PushTypeWeb {
		return errors.New("web push only")
	}
	recorder.endpoints <- endpoint
	return nil
}

type recordingInstagram struct {
	*igconnector.IGClient
	recorder *pushRecorder
}

func (client *recordingInstagram) RegisterPushNotifications(_ context.Context, pushType bridgev2.PushType, endpoint string) error {
	return client.recorder.register(pushType, endpoint)
}

type recordingMessenger struct {
	*connector.MetaClient
	recorder *pushRecorder
}

func (client *recordingMessenger) RegisterPushNotifications(_ context.Context, pushType bridgev2.PushType, endpoint string) error {
	return client.recorder.register(pushType, endpoint)
}

// linkRecordingLogin links an unconnected account whose client records push registrations.
func linkRecordingLogin(t *testing.T, runtime *Runtime, source metaSource, accountID string) (*bridgev2.UserLogin, *pushRecorder) {
	t.Helper()
	login := linkMetaLogin(t, runtime, source, accountID)
	recorder := &pushRecorder{endpoints: make(chan string, 8)}
	switch client := login.Client.(type) {
	case *igconnector.IGClient:
		login.Client = &recordingInstagram{client, recorder}
	case *connector.MetaClient:
		login.Client = &recordingMessenger{client, recorder}
	default:
		t.Fatalf("unexpected %s client %T", source.network, login.Client)
	}
	return login, recorder
}

func registerRelayEndpoint(t *testing.T, runtime *Runtime) (registerSourcePushResponse, error) {
	t.Helper()
	encoded, err := json.Marshal(registerSourcePushRequest{Network: runtime.network, ConnectionID: runtime.connectionID,
		Generation: runtime.generation, Endpoint: relayEndpoint})
	if err != nil {
		t.Fatal(err)
	}
	answer, err := runtime.Call("registerSourcePush", string(encoded))
	if err != nil {
		return registerSourcePushResponse{}, err
	}
	var response registerSourcePushResponse
	if err := json.Unmarshal([]byte(answer), &response); err != nil {
		t.Fatal(err)
	}
	return response, nil
}

func nextEndpoint(t *testing.T, recorder *pushRecorder) string {
	t.Helper()
	select {
	case endpoint := <-recorder.endpoints:
		return endpoint
	case <-time.After(5 * time.Second):
		t.Fatal("the source was never asked to register the endpoint")
		return ""
	}
}

func awaitConnection(t *testing.T, runtime *Runtime, accountIDs ...string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	select {
	case <-runtime.metaOnline.wait(ctx, accountIDs):
	case <-ctx.Done():
		t.Fatal("the account's state never reached the runtime")
	}
}

func TestUpstreamOffersWebPushToTheFlowsTheAppUses(t *testing.T) {
	for _, source := range metaPushSources {
		t.Run(source.network, func(t *testing.T) {
			runtime, _ := openMetaRuntime(t, source.network)
			login := linkMetaLogin(t, runtime, source, "100000000001")
			pushable, ok := login.Client.(bridgev2.PushableNetworkAPI)
			if !ok {
				t.Fatalf("%T takes no push", login.Client)
			}
			configs := pushable.GetPushConfigs()
			if configs == nil || configs.Web == nil || configs.Web.VapidKey == "" || configs.FCM != nil {
				t.Fatalf("push configs = %+v", configs)
			}
		})
	}
}

// A Messenger Android session takes FCM only, to a sender id the relay cannot
// carry: the app does not use that flow, and registers nothing for it.
func TestAMessengerAndroidSessionCountsAsUnsupported(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "facebook_messenger")
	login := linkMetaLogin(t, runtime, metaSource{network: "facebook_messenger", platform: types.MessengerLiteAndroid}, "100000000001")
	login.Metadata.(*metaid.UserLoginMetadata).NativeSession = &types.NativeSession{
		AccessToken: "session", AppID: useragent.MessengerLiteAndroidAppID,
	}
	configs := login.Client.(bridgev2.PushableNetworkAPI).GetPushConfigs()
	if configs == nil || configs.Web != nil || configs.FCM == nil {
		t.Fatalf("Android native push configs = %+v", configs)
	}
	if got, err := registerRelayEndpoint(t, runtime); err != nil || got != (registerSourcePushResponse{Unsupported: 1}) {
		t.Fatalf("registration = %+v, %v", got, err)
	}
}

func TestAMetaAccountIsRegisteredWhenItConnectsAndWhenTheAppAsksAgain(t *testing.T) {
	for _, source := range metaPushSources {
		t.Run(source.network, func(t *testing.T) {
			runtime, _ := openMetaRuntime(t, source.network)
			login, recorder := linkRecordingLogin(t, runtime, source, "100000000001")
			// The account has no web client before its first connection: nothing to register yet.
			if got, err := registerRelayEndpoint(t, runtime); err != nil || got != (registerSourcePushResponse{}) {
				t.Fatalf("before connecting = %+v, %v", got, err)
			}
			if len(recorder.endpoints) != 0 {
				t.Fatal("an account that had not connected was registered")
			}
			login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnecting})
			login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnected})
			if got := nextEndpoint(t, recorder); got != relayEndpoint {
				t.Fatalf("the connection registered %q", got)
			}
			awaitConnection(t, runtime, "100000000001")
			if got, err := registerRelayEndpoint(t, runtime); err != nil || got != (registerSourcePushResponse{Registered: 1}) {
				t.Fatalf("while connected = %+v, %v", got, err)
			}
			if got := nextEndpoint(t, recorder); got != relayEndpoint {
				t.Fatalf("the app's request registered %q", got)
			}
			// A source that logged the account out is reported, not retried as a failure.
			recorder.fail(bridgev2.ErrNotLoggedIn)
			if got, err := registerRelayEndpoint(t, runtime); err != nil || got != (registerSourcePushResponse{LoggedOut: 1}) {
				t.Fatalf("logged out = %+v, %v", got, err)
			}
			// A refusal fails the request without echoing the endpoint the source's error carries.
			recorder.fail(errors.New("refused " + relayEndpoint))
			_, err := registerRelayEndpoint(t, runtime)
			if err == nil || strings.Contains(err.Error(), "relay.example.test") {
				t.Fatalf("a refusal answered %v", err)
			}
		})
	}
}

func TestMetaConnectionStatesFollowTheBridge(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "instagram")
	pending := func(account string) bool {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
		defer cancel()
		select {
		case <-runtime.metaOnline.wait(ctx, []string{account}):
			return false
		case <-ctx.Done():
			return true
		}
	}
	observe := func(state status.BridgeStateEvent) {
		runtime.observeSourceStatus(localmatrix.BridgeStatus{AccountID: "a", State: state})
	}
	if !pending("a") {
		t.Fatal("an account that never connected counted as caught up")
	}
	if runtime.passQuiet() != notify.Quiet {
		t.Fatal("a pass with no linked account waited out the Meta quiet window")
	}
	linkMetaLogin(t, runtime, metaPushSources[0], "a")
	if runtime.passQuiet() != metaQuiet {
		t.Fatal("a pass for a linked Meta account used the short quiet window")
	}
	observe(status.StateConnected)
	if pending("a") || !runtime.metaOnline.isSynced("a") {
		t.Fatal("a connected account kept the pass waiting")
	}
	observe(status.StateTransientDisconnect)
	if !pending("a") || runtime.metaOnline.isSynced("a") {
		t.Fatal("a disconnected account counted as caught up")
	}
	observe(status.StateBadCredentials)
	if pending("a") || runtime.metaOnline.isSynced("a") {
		t.Fatal("an account the source rejected held the pass")
	}
	observe(status.StateConnecting) // the owner signed in again
	if !pending("a") {
		t.Fatal("a reconnecting account counted as caught up")
	}
	observe(status.StateRunning)
	if !pending("a") {
		t.Fatal("a state that says nothing about the connection ended the wait")
	}
	// Other sources keep their own signals.
	whatsapp := openPushRuntime(t, "whatsapp")
	whatsapp.observeSourceStatus(localmatrix.BridgeStatus{AccountID: "a", State: status.StateConnected})
	if whatsapp.metaOnline.isSynced("a") {
		t.Fatal("a WhatsApp state was read as a Meta connection")
	}
	if quiet := pushQuietFor("whatsapp"); quiet != notify.Quiet || pushQuietFor("instagram") != metaQuiet || pushQuietFor("facebook_messenger") != metaQuiet {
		t.Fatalf("quiet windows: whatsapp %v", quiet)
	}
}

type passResult struct {
	batch notify.Batch
	err   error
	at    time.Time
}

func startPass(t *testing.T, runtime *Runtime, after string) <-chan passResult {
	t.Helper()
	done := make(chan passResult, 1)
	go func() {
		encoded, err := runtime.TakePushNotifications(after, 20_000)
		result := passResult{err: err, at: time.Now()}
		if err == nil {
			err = json.Unmarshal([]byte(encoded), &result.batch)
			result.err = err
		}
		done <- result
	}()
	return done
}

func TestAMetaPushPassWaitsForTheConnectionThenForTheStoreToSettle(t *testing.T) {
	for _, source := range metaPushSources {
		t.Run(source.network, func(t *testing.T) {
			runtime, _ := openMetaRuntime(t, source.network)
			runtime.pushQuiet = 100 * time.Millisecond
			login := linkMetaLogin(t, runtime, source, "100000000001")
			armed, err := runtime.NotificationCursor()
			if err != nil {
				t.Fatal(err)
			}
			// The push woke the app and the account is still signing in.
			login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnecting})
			pass := startPass(t, runtime, armed)
			select {
			case <-pass:
				t.Fatal("the pass read before the account connected")
			case <-time.After(400 * time.Millisecond):
			}
			connected := time.Now()
			login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnected})
			// The source hands over the backlog after it reports the connection.
			for index, text := range []string{"Are you free tonight?", "Bring the charger"} {
				saveIncomingAt(t, runtime, "meta-"+string(rune('a'+index)), text, time.Now().Add(time.Second))
			}
			result := <-pass
			if result.err != nil || !result.batch.CaughtUp || len(result.batch.Chats) != 1 || len(result.batch.Chats[0].Lines) != 2 ||
				result.batch.Chats[0].Lines[0].Text != "Are you free tonight?" || result.at.Before(connected) {
				t.Fatalf("pass = %+v, %v", result.batch, result.err)
			}
			// A pass that starts after the batch shows nothing new.
			again := <-startPass(t, runtime, result.batch.Cursor)
			if again.err != nil || len(again.batch.Chats) != 0 {
				t.Fatalf("second pass = %+v, %v", again.batch, again.err)
			}
		})
	}
}

func TestAMetaPushPassDoesNotWaitForAnAccountTheSourceRejected(t *testing.T) {
	runtime, _ := openMetaRuntime(t, "facebook_messenger")
	runtime.pushQuiet = 50 * time.Millisecond
	login := linkMetaLogin(t, runtime, metaPushSources[1], "100000000001")
	login.BridgeState.Send(status.BridgeState{StateEvent: status.StateBadCredentials, Error: "meta-cookie-removed"})
	awaitConnection(t, runtime, "100000000001")
	started := time.Now()
	result := <-startPass(t, runtime, "")
	if result.err != nil || !result.batch.CaughtUp || len(result.batch.Chats) != 0 || time.Since(started) > 5*time.Second {
		t.Fatalf("pass = %+v, %v after %v", result.batch, result.err, time.Since(started))
	}
}
