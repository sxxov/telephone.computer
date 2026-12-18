package notify_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	corev1 "telephone.computer/core/api/gen/core/v1"
	"telephone.computer/core/harness/app"
	"telephone.computer/core/harness/backend"
	"telephone.computer/core/harness/launch"
	"telephone.computer/core/harness/phone"
	"telephone.computer/core/networks/whatsapp"
	"telephone.computer/shared/chime"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/random"
)

// other is the second account the core links.
const other = "15550000002"

// pushToken is the app's token at FCM, and challenge what our server's challenge doorbell carries to it: an
// identifier and a secret, which the sentinel stands for.
const (
	pushToken = "fcm-" + sink.Sentinel
	challenge = "c-" + sink.Sentinel
)

// A token the app sets twice, in the foreground, is proven once and gives each linked account one endpoint. The first
// SetPushToken asks our server to ring the token, which answers unproven and sends it a challenge doorbell; the app
// hands that doorbell to Wake, whose echo proves the token and gives each account an endpoint under a reference of its
// own: a random token (random.MakeToken), never the account's number. The second SetPushToken only asks to ring the
// token again, which is proven by then, and asks no account an endpoint, since each holds one for this token. The
// strict stub fails any other call to our server, and any it expects but is not sent.
func TestATokenSetTwiceIsProvenOnceAndGivesEachAccountOneEndpoint(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		stubbed := serveRegistration(t)
		server := phone.New(t)
		network := whatsapp.New()
		c := launch.StartSignedInCore(t, network, server, t.TempDir(), "s-"+sink.Sentinel, stubbed.Transport)
		t.Cleanup(func() {
			if err := c.Close(); err != nil {
				t.Error(err)
			}
		})
		for _, number := range []string{user, other} {
			app.LinkByCode(t, c.Services.Account, "Pairing code", number, server.AddPhone(number).EnterPairingCode)
			synctest.Wait()
		}
		if _, err := c.Services.Lifecycle.Foreground(t.Context(), &corev1.ForegroundRequest{}); err != nil {
			t.Fatal(err)
		}
		// Foreground answers once it has started the memory windows' loop, not once the loop has signed the leftover
		// token out and read the state: without this wait, a loaded machine reaches the core's close first, which ends
		// the loop before those calls the stub expects.
		synctest.Wait()
		set := &corev1.SetPushTokenRequest{Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: pushToken}
		if _, err := c.Services.Push.SetPushToken(t.Context(), set); err != nil {
			t.Fatal(err)
		}
		if _, err := c.Services.Lifecycle.Wake(t.Context(), &corev1.WakeRequest{Doorbell: formatChallenge(t)}); err != nil {
			t.Fatal(err)
		}
		if _, err := c.Services.Push.SetPushToken(t.Context(), set); err != nil {
			t.Fatal(err)
		}
		references, err := backend.ListPushReferences(stubbed)
		if err != nil {
			t.Fatal(err)
		}
		if len(references) != 2 || references[0] == references[1] {
			t.Fatalf("our server gave endpoints under %d references, distinct: %t; want one for each account",
				len(references), len(references) == 2 && references[0] != references[1])
		}
		minted, err := random.MakeToken()
		if err != nil {
			t.Fatal(err)
		}
		for _, reference := range references {
			if len(reference) != len(minted) || strings.Contains(reference, user) || strings.Contains(reference, other) {
				t.Errorf("a reference of %d characters names an account's number: %t; want a random token's %d",
					len(reference), strings.Contains(reference, user) || strings.Contains(reference, other),
					len(minted))
			}
		}
	})
}

// serveRegistration returns our server as the test meets it, strict: the memory windows' calls once the app is in
// the foreground (the sign-out of the token Start took as an earlier install's, and a read of a state that assigns no
// chat and holds for the test), then the one unproven call, the challenge's echo, one endpoint for each account, and
// the second SetPushToken's call.
func serveRegistration(t *testing.T) *http.Client {
	signedOut, err1 := backend.AnswerSignOut()
	state, err2 := backend.AnswerState("", backend.MakePaidState(1), time.Hour)
	unproven, err3 := backend.ExpectPushProof(pushToken, "", false)
	echo, err4 := backend.ExpectPushProof(pushToken, challenge, true)
	given, err5 := backend.AnswerPushEndpoint(backend.Server + "/push/" + sink.Sentinel)
	again, err6 := backend.ExpectPushProof(pushToken, "", true)
	if err := errors.Join(err1, err2, err3, err4, err5, err6); err != nil {
		t.Fatal(err)
	}
	return stub.New(t, slices.Concat([]stub.Exchange{signedOut, state, unproven, echo},
		[]stub.Exchange{backend.ExpectPushEndpoint(pushToken, given), backend.ExpectPushEndpoint(pushToken, given)},
		[]stub.Exchange{again})...)
}

// formatChallenge returns the challenge doorbell as the OS delivers it, FCM's data in JSON.
func formatChallenge(t *testing.T) string {
	encoded, err := chime.Encode(&apiv1.Doorbell{Challenge: challenge})
	if err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(map[string]string{chime.Key: encoded})
	if err != nil {
		t.Fatal(err)
	}
	return string(payload)
}
