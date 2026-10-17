package mobile

import (
	"testing"
	"time"

	"go.mau.fi/whatsmeow/types/events"
	"maunium.net/go/mautrix/bridgev2/status"

	"telephone.computer/connector-runtime/localmatrix"
)

// The app has no network observer, so the source's own reconnect is the
// checklist's "network back" trigger (C131): a fact failing and waiting out its
// backoff runs again at once, while an ordinary source event waits for it.

// reconnectWithin is how long a reconnect has to retry a failing device fact.
// The device fact's first backoff is a second, so a retry inside this is the
// event's, not the timer's.
const reconnectWithin = 500 * time.Millisecond

// startFailingDevice starts the service against an API whose device registration
// answers 503 once, and waits until the fact is failing and waiting out its backoff.
func startFailingDevice(t *testing.T, runtime *Runtime) *setupAPI {
	t.Helper()
	api := startSetupAPI(t)
	api.deviceFailures = 1
	if err := runtime.StartSync(syncConfigFor(t, api.server.URL)); err != nil {
		t.Fatal(err)
	}
	awaitSetup(t, runtime, "device_registered", "failing", "unsupported_answer")
	if got := len(api.deviceRequests()); got != 1 {
		t.Fatalf("device requests before the reconnect = %d, want the one that failed", got)
	}
	return api
}

// awaitRetryWithin waits for the failed device registration to be asked again.
func awaitRetryWithin(t *testing.T, api *setupAPI, since time.Time, limit time.Duration) {
	t.Helper()
	for len(api.deviceRequests()) < 2 {
		if time.Since(since) > limit {
			t.Fatalf("the device fact was not retried within %v of the reconnect", limit)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestWhatsAppConnectingAgainRetriesAFailingDeviceFactAtOnce(t *testing.T) {
	server := startFakeWhatsApp(t)
	runtime := openWhatsAppSourceRuntime(t)
	client := connectFakeWhatsApp(t, server, runtime, "60123456891")
	api := startFailingDevice(t, runtime)

	at := time.Now()
	client.Client.DangerousInternals().DispatchEvent(&events.Connected{})
	awaitRetryWithin(t, api, at, reconnectWithin)
	awaitSetup(t, runtime, "device_registered", "done", "")
	if got := len(api.deviceRequests()); got != 2 {
		t.Fatalf("device requests = %d, want the failure and one retry", got)
	}
}

func TestAMetaAccountConnectingRetriesAFailingDeviceFactAtOnceAndOtherStatesWaitForTheBackoff(t *testing.T) {
	runtime := openPushRuntime(t, "instagram")
	api := startFailingDevice(t, runtime)
	observe := func(state status.BridgeStateEvent) {
		runtime.observeSourceStatus(localmatrix.BridgeStatus{AccountID: "a", State: state})
	}

	// The connection dropping and trying again is no reason to ask the API.
	observe(status.StateTransientDisconnect)
	observe(status.StateConnecting)
	time.Sleep(reconnectWithin / 2)
	if got := len(api.deviceRequests()); got != 1 {
		t.Fatalf("a state short of connected asked the API %d times, want it to wait out the backoff", got)
	}

	at := time.Now()
	observe(status.StateConnected)
	awaitRetryWithin(t, api, at, reconnectWithin)
	awaitSetup(t, runtime, "device_registered", "done", "")
}
