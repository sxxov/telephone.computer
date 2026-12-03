package identity_test

import (
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/firebase"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/shared/database"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/sensitive"
)

// answerDelivered answers a send FCM takes.
func answerDelivered() stub.Exchange { return firebase.Send(http.StatusOK, firebase.Delivered) }

// startRinging returns identity over f, logging to log, whose challenges go through FCM, which answers sends in turn;
// and FCM's stub, which firebase.ReadRings reads.
func startRinging(t *testing.T, f *database.File, log io.Writer, sends ...stub.Exchange) (*identity.Service, *http.Client) {
	sender, client := firebase.New(t, sends...)
	return buildServiceWaitingOn(f, log, (&bucket.Landing{}).Wait, push.Gateways{FCM: sender}), client
}

// setRegistration calls SetPushRegistration as the device whose session token is held, for its FCM token, naming
// linked, echoing challenge; it returns the device's id and the answer.
func setRegistration(ctx context.Context, s *identity.Service, held, token, linked, challenge string) (
	string, *apiv1.SetPushRegistrationResponse, error,
) {
	ctx, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceSetPushRegistrationProcedure, held)
	if err != nil {
		return "", nil, err
	}
	res, err := s.SetPushRegistration(ctx, apiv1server.SetPushRegistrationRequest{
		Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: token, Login: linked,
		Challenge: sensitive.NewSecret(challenge),
	})
	return session.ReadCaller(ctx).Device, res, err
}

// readChallenge returns the challenge FCM last rang token with, under the challenges' own collapse key, or "" for none.
func readChallenge(t *testing.T, client *http.Client, token string) string {
	last := ""
	for _, rang := range firebase.ReadRings(t, client) {
		if rang.Token == token {
			if rang.Collapse != "challenge" || rang.Doorbell.GetLogin() != "" {
				t.Errorf("a challenge rang under %q naming linked account %q, want its own collapse key and no linked account",
					rang.Collapse, rang.Doorbell.GetLogin())
			}
			last = rang.Doorbell.GetChallenge()
		}
	}
	return last
}

// prove sets the FCM token of the device whose session token is held, as a device does: a call that sends the token a
// challenge, then the challenge echoed, naming linked. It returns the device's id and the linked account's endpoint.
func prove(ctx context.Context, t *testing.T, s *identity.Service, client *http.Client, held, token, linked string) (
	string, string, error,
) {
	if _, res, err := setRegistration(ctx, s, held, token, linked, ""); err != nil || res.GetProven() || res.GetEndpoint() != "" {
		t.Fatalf("the first call = %v, %v; want unproven, with no endpoint", res, err)
	}
	device, res, err := setRegistration(ctx, s, held, token, linked, readChallenge(t, client, token))
	if err == nil && !res.GetProven() {
		t.Fatalf("the echo = %v; want proven", res)
	}
	return device, res.GetEndpoint(), err
}

// parseSecret returns the secret of an endpoint the server gave, or fails the test.
func parseSecret(t *testing.T, pushURL string) string {
	secret, ok := strings.CutPrefix(pushURL, publicURL+push.Path)
	if !ok || len(secret) != base64.RawURLEncoding.EncodedLen(identity.TokenBytes) || strings.Contains(secret, "/") {
		t.Errorf("an endpoint is %q, want the server's push route and a secret of TokenBytes", pushURL)
	}
	return secret
}

// A token rings a device only once the device proves it holds it: the first call sends the token a challenge and
// writes nothing, and the echo sets the registration and gives the linked account its endpoint. Later calls on the
// proven token send no challenge: each gives its linked account a new endpoint, replacing that linked account's alone.
// control.db keeps each endpoint's secret only as a digest.
func TestATokenRingsADeviceOnlyOnceProven(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s, fcm := startRinging(t, f, log, answerDelivered())
		ctx := t.Context()
		held, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		if _, res, err := setRegistration(ctx, s, held, "fcm-1", "linked-a", ""); err != nil || res.GetProven() {
			t.Fatalf("the first call = %v, %v; want unproven", res, err)
		}
		if n, err := countRows(f, "push_registrations", "1"); err != nil || n != 0 {
			t.Fatalf("an unproven call left %d registrations, %v; want none", n, err)
		}
		device, first, err := setRegistration(ctx, s, held, "fcm-1", "linked-a", readChallenge(t, fcm, "fcm-1"))
		if err != nil || !first.GetProven() {
			t.Fatalf("the echo = %v, %v; want proven", first, err)
		}
		_, again, err := setRegistration(ctx, s, held, "fcm-1", "linked-a", "")
		if err != nil || !again.GetProven() {
			t.Fatalf("a call on the proven token = %v, %v; want proven, with no challenge", again, err)
		}
		_, other, err := setRegistration(ctx, s, held, "fcm-1", "linked-b", "")
		if err != nil {
			t.Fatal(err)
		}
		_, none, err := setRegistration(ctx, s, held, "fcm-1", "", "")
		if err != nil || !none.GetProven() || none.GetEndpoint() != "" {
			t.Fatalf("a call naming no linked account = %v, %v; want proven, with no endpoint", none, err)
		}
		secrets := []string{parseSecret(t, first.GetEndpoint()), parseSecret(t, again.GetEndpoint()),
			parseSecret(t, other.GetEndpoint())}
		if secrets[0] == secrets[1] || secrets[1] == secrets[2] {
			t.Errorf("endpoints %q; want a new one each call", secrets)
		}
		rows, err := dump(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, secret := range secrets {
			if strings.Contains(rows, secret) {
				t.Errorf("control.db holds an endpoint's secret:\n%s", rows)
			}
		}
		if n, err := countRows(f, "push_linked_accounts", "device_id = ?", device); err != nil || n != 2 {
			t.Errorf("the device has %d linked accounts' endpoints, %v; want one for each linked account", n, err)
		}
		if rung := firebase.ReadRings(t, fcm); len(rung) != 1 {
			t.Errorf("FCM rang %d doorbells, want the one challenge", len(rung))
		}
	})
}

// A proven token rings one device, the last to prove it: it leaves every other device that held it, another
// account's included, with their linked accounts' endpoints. A call that does not prove it changes nothing: one without
// a challenge sends one, and one with a challenge sent to no one is refused with FailedPrecondition. A token change
// keeps the device's endpoints.
func TestAProvenTokenLeavesEveryOtherDevice(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s, fcm := startRinging(t, f, log, answerDelivered(), answerDelivered(), answerDelivered(), answerDelivered())
		ctx := t.Context()
		old, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		restored, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		eve, err := signIn(ctx, s, "eve", 3)
		if err != nil {
			t.Fatal(err)
		}
		oldID, _, err := prove(ctx, t, s, fcm, old, "fcm-1", "linked-a")
		if err != nil {
			t.Fatal(err)
		}
		before, err := dump(f)
		if err != nil {
			t.Fatal(err)
		}
		if _, res, err := setRegistration(ctx, s, eve, "fcm-1", "linked-e", "not the challenge"); err == nil ||
			connect.CodeOf(err) != connect.CodeFailedPrecondition || res != nil {
			t.Fatalf("eve echoing a challenge she was not sent = %v, %v; want FailedPrecondition", res, err)
		}
		if after, err := dump(f); err != nil || after != before {
			t.Errorf("the refused call changed control.db, %v:\n%s\nwant\n%s", err, after, before)
		}
		restoredID, _, err := prove(ctx, t, s, fcm, restored, "fcm-1", "linked-a")
		if err != nil {
			t.Fatal(err)
		}
		for _, table := range []string{"push_registrations", "push_linked_accounts"} {
			if n, err := countRows(f, table, "device_id = ?", oldID); err != nil || n != 0 {
				t.Errorf("the old device keeps %d rows of %s, %v; want its token gone to the new one", n, table, err)
			}
		}
		<-time.After(push.Pace)
		if _, _, err := prove(ctx, t, s, fcm, restored, "fcm-2", ""); err != nil {
			t.Fatal(err)
		}
		if n, err := countRows(f, "push_linked_accounts", "device_id = ?", restoredID); err != nil || n != 1 {
			t.Errorf("after a token change, the device has %d linked accounts' endpoints, %v; want its one kept", n, err)
		}
		eveID, _, err := prove(ctx, t, s, fcm, eve, "fcm-2", "linked-e")
		if err != nil {
			t.Fatalf("eve proving the token = %v, want it taken from ana's device", err)
		}
		if n, err := countRows(f, "push_registrations", "token = 'fcm-2' AND device_id = ?", eveID); err != nil || n != 1 {
			t.Errorf("eve's device has %d registrations of the token, %v; want 1", n, err)
		}
		if n, err := countRows(f, "push_registrations", "device_id = ?", restoredID); err != nil || n != 0 {
			t.Errorf("ana's device keeps %d registrations, %v; want the token gone to eve's", n, err)
		}
	})
}

// A token is sent one challenge per 10 s: a call within 10 s of the last sends none, and that one serves, whichever
// device asked for it. Its echo is taken for a minute, and once: a later echo is refused with FailedPrecondition, and
// the device calls again without one. A device whose call came within 10 s of another's, which knew the token, proves
// it by echoing the challenge the other's call sent, so no caller keeps the token's holder from proving it.
func TestAChallengeIsPacedAndHeldForAMinute(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s, fcm := startRinging(t, f, log, answerDelivered(), answerDelivered(), answerDelivered())
		ctx := t.Context()
		held, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		for range 2 {
			if _, res, err := setRegistration(ctx, s, held, "fcm-1", "", ""); err != nil || res.GetProven() {
				t.Fatalf("a call = %v, %v; want unproven", res, err)
			}
			time.Sleep(10*time.Second - time.Millisecond)
		}
		if rung := firebase.ReadRings(t, fcm); len(rung) != 1 {
			t.Fatalf("two calls 10 s apart less a millisecond rang %d challenges, want 1", len(rung))
		}
		first := readChallenge(t, fcm, "fcm-1")
		time.Sleep(time.Minute)
		if _, res, err := setRegistration(ctx, s, held, "fcm-1", "", first); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("echoing a challenge a minute old = %v, %v; want FailedPrecondition", res, err)
		}
		if _, _, err := prove(ctx, t, s, fcm, held, "fcm-1", ""); err != nil {
			t.Fatal(err)
		}
		if _, res, err := setRegistration(ctx, s, held, "fcm-2", "", first); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("echoing a spent challenge for another token = %v, %v; want FailedPrecondition", res, err)
		}

		holder, err := signIn(ctx, s, "ben", 2)
		if err != nil {
			t.Fatal(err)
		}
		<-time.After(push.Pace)
		if _, res, err := setRegistration(ctx, s, held, "fcm-3", "", ""); err != nil || res.GetProven() {
			t.Fatalf("the call of a device that knows the token = %v, %v; want unproven", res, err)
		}
		time.Sleep(5 * time.Second)
		if _, res, err := setRegistration(ctx, s, holder, "fcm-3", "", ""); err != nil || res.GetProven() {
			t.Fatalf("the holder's call 5 s later = %v, %v; want unproven, with no challenge of its own", res, err)
		}
		if rung := firebase.ReadRings(t, fcm); len(rung) != 3 {
			t.Fatalf("FCM rang %d challenges, want 3: the holder's call within 10 s sends none", len(rung))
		}
		sent := readChallenge(t, fcm, "fcm-3")
		holderID, res, err := setRegistration(ctx, s, holder, "fcm-3", "", sent)
		if err != nil || !res.GetProven() {
			t.Fatalf("the holder echoing the challenge the other call sent = %v, %v; want proven", res, err)
		}
		if n, err := countRows(f, "push_registrations", "token = 'fcm-3' AND device_id = ?", holderID); err != nil || n != 1 {
			t.Errorf("the holder's device has %d registrations of the token, %v; want 1", n, err)
		}
		if _, res, err := setRegistration(ctx, s, held, "fcm-3", "", sent); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Errorf("the other device echoing the spent challenge = %v, %v; want FailedPrecondition", res, err)
		}
	})
}

func TestOneDeviceSendsOneChallengeAcrossTokensPerPace(t *testing.T) {
	t.Parallel()
	for name, echo := range map[string]bool{"challenge pending": false, "challenge spent": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				s, fcm := startRinging(t, control.Open(t), log, answerDelivered(), answerDelivered())
				ctx := t.Context()
				held, err := signIn(ctx, s, "ana", 1)
				if err != nil {
					t.Fatal(err)
				}
				if _, res, err := setRegistration(ctx, s, held, "fcm-1", "", ""); err != nil || res.GetProven() {
					t.Fatalf("the first call = %v, %v; want unproven", res, err)
				}
				if echo {
					_, res, err := setRegistration(ctx, s, held, "fcm-1", "", readChallenge(t, fcm, "fcm-1"))
					if err != nil || !res.GetProven() {
						t.Fatalf("the echo = %v, %v; want proven", res, err)
					}
				}
				for _, token := range []string{"fcm-2", "fcm-3", "fcm-4"} {
					if _, res, err := setRegistration(ctx, s, held, token, "", ""); err != nil || res.GetProven() {
						t.Errorf("the call for %s = %v, %v; want unproven", token, res, err)
					}
				}
				if rung := firebase.ReadRings(t, fcm); len(rung) != 1 {
					t.Fatalf("FCM rang %d challenges within Pace, want 1", len(rung))
				}
				<-time.After(push.Pace)
				if _, res, err := setRegistration(ctx, s, held, "fcm-4", "", ""); err != nil || res.GetProven() {
					t.Fatalf("the call after Pace = %v, %v; want unproven", res, err)
				}
				if readChallenge(t, fcm, "fcm-4") == "" {
					t.Error("the call after Pace sent no challenge")
				}
			})
		})
	}
}

// A device keeps endpoints for three linked accounts at most: a fourth linked account replaces the endpoint set longest
// ago, in the same write, and that endpoint stops working. Giving a kept linked account a new endpoint evicts none, and
// makes it the newest.
func TestADeviceKeepsThreeLinkedAccountsEndpoints(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s, fcm := startRinging(t, f, log, answerDelivered())
		ctx := t.Context()
		held, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		device, first, err := prove(ctx, t, s, fcm, held, "fcm-1", "linked-d")
		if err != nil {
			t.Fatal(err)
		}
		endpoints := map[string]string{"linked-d": first}
		kept := func(linkedAccounts ...string) {
			for linked, pushURL := range endpoints {
				n, err := countRows(f, "push_linked_accounts", "device_id = ? AND linked_account = ? AND secret = ?", device, linked,
					digest.Sum(digest.PushSecret, parseSecret(t, pushURL)))
				if want := slices.Contains(linkedAccounts, linked); err != nil || (n == 1) != want {
					t.Errorf("%s's endpoint is kept %d times, %v; want kept: %v", linked, n, err, want)
				}
			}
			if n, err := countRows(f, "push_linked_accounts", "device_id = ?", device); err != nil || n != len(linkedAccounts) {
				t.Errorf("the device keeps %d linked accounts' endpoints, %v; want %d", n, err, len(linkedAccounts))
			}
		}
		for _, linked := range []string{"linked-c", "linked-b", "linked-a", "linked-c", "linked-e"} {
			time.Sleep(time.Millisecond)
			_, res, err := setRegistration(ctx, s, held, "fcm-1", linked, "")
			if err != nil || !res.GetProven() {
				t.Fatalf("setting %s = %v, %v; want proven, with an endpoint", linked, res, err)
			}
			endpoints[linked] = res.GetEndpoint()
			if linked == "linked-a" {
				kept("linked-c", "linked-b", "linked-a")
			}
		}
		kept("linked-c", "linked-a", "linked-e")
	})
}

// A token the gateway refuses, or of a gateway the server rings nothing through, is refused with FailedPrecondition,
// and the device may call again at once.
func TestATokenNoGatewayTakesIsRefused(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s, _ := startRinging(t, f, log, firebase.Send(http.StatusNotFound, firebase.Unregistered), answerDelivered())
		ctx := t.Context()
		held, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		if _, res, err := setRegistration(ctx, s, held, "fcm-gone", "", ""); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("a token no install takes = %v, %v; want FailedPrecondition", res, err)
		}
		if _, res, err := setRegistration(ctx, s, held, "fcm-gone", "", ""); err != nil || res.GetProven() {
			t.Fatalf("calling again at once = %v, %v; want a challenge sent", res, err)
		}
		<-time.After(push.Pace)
		apns, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceSetPushRegistrationProcedure, held)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.SetPushRegistration(apns, apiv1server.SetPushRegistrationRequest{
			Gateway: apiv1.PushGateway_PUSH_GATEWAY_APNS, Token: "apns-1",
		}); connect.CodeOf(err) != connect.CodeFailedPrecondition {
			t.Fatalf("an APNs token = %v; want FailedPrecondition, since the server rings nothing through APNs", err)
		}
	})
}

func TestAChallengeToAnotherProjectsTokenIsRefused(t *testing.T) {
	t.Parallel()
	const mismatch = `{"error":{"code":403,"message":"` + sink.Sentinel + `","status":"PERMISSION_DENIED",` +
		`"details":[{"@type":"type.googleapis.com/google.firebase.fcm.v1.FcmError","errorCode":"SENDER_ID_MISMATCH"}]}}`
	for name, tc := range map[string]struct {
		status int
		body   string
		want   connect.Code
	}{
		"sender mismatch": {http.StatusForbidden, mismatch, connect.CodeFailedPrecondition},
		"other 403":       {http.StatusForbidden, sink.Sentinel, connect.CodeUnknown},
		"other status":    {http.StatusInternalServerError, mismatch, connect.CodeUnknown},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				s, _ := startRinging(t, control.Open(t), log, firebase.Send(tc.status, tc.body))
				ctx := t.Context()
				held, err := signIn(ctx, s, "ana", 1)
				if err != nil {
					t.Fatal(err)
				}
				_, res, err := setRegistration(ctx, s, held, "fcm-foreign", "", "")
				if err == nil || connect.CodeOf(err) != tc.want || res != nil {
					t.Fatalf("the call = %v, %v; want %v", res, err, tc.want)
				}
				if form, holds := sink.FindSentinel(err.Error()); holds {
					t.Errorf("the refusal quotes the answer, %s", form)
				}
			})
		})
	}
}

// A device revoked while it proves its token keeps no registration: whichever write commits first, the registration
// goes with the device, or is refused for want of one.
func TestARevokeRacingAPushRegistrationLeavesNone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s, fcm := startRinging(t, f, log, answerDelivered())
		ctx := t.Context()
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		lost, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		lostID, res, err := setRegistration(ctx, s, lost, "fcm-lost", "linked-a", "")
		if err != nil || res.GetProven() {
			t.Fatalf("the first call = %v, %v; want unproven", res, err)
		}
		challenge := readChallenge(t, fcm, "fcm-lost")
		phoneCtx, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceRevokeProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		lostCtx, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceSetPushRegistrationProcedure, lost)
		if err != nil {
			t.Fatal(err)
		}
		var racers sync.WaitGroup
		racers.Go(func() {
			if _, err := s.Revoke(phoneCtx, apiv1server.DeviceServiceRevokeRequest{DeviceId: lostID}); err != nil {
				t.Errorf("Revoke = %v", err)
			}
		})
		racers.Go(func() {
			_, err := s.SetPushRegistration(lostCtx, apiv1server.SetPushRegistrationRequest{
				Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: "fcm-lost", Login: "linked-a",
				Challenge: sensitive.NewSecret(challenge),
			})
			if err != nil && connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Errorf("SetPushRegistration = %v, want success or Unauthenticated", err)
			}
		})
		racers.Wait()
		for _, table := range []string{"push_registrations", "push_linked_accounts"} {
			if n, err := countRows(f, table, "1"); err != nil || n != 0 {
				t.Errorf("control.db keeps %d rows of %s, %v; want none", n, table, err)
			}
		}
	})
}
