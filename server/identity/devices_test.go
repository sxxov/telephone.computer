package identity

import (
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/harness/apple"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/firebase"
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

// startRinging returns identity over f, logging to log, whose challenges go through FCM, which answers sends in turn;
// and FCM's stub, which firebase.ReadRings reads.
func startRinging(t *testing.T, f *database.File, log io.Writer, sends ...stub.Exchange) (*Service, *http.Client) {
	sender, client := firebase.New(t, sends...)
	return buildServiceWaitingOn(f, log, (&bucket.Landing{}).Wait, push.Gateways{FCM: sender}), client
}

// setRegistration calls SetPushRegistration as the device whose session token is held, for its FCM token, naming linked
// account, echoing challenge; it returns the device's id and the answer.
func setRegistration(ctx context.Context, s *Service, held, token, reference, challenge string) (
	string, *apiv1.SetPushRegistrationResponse, error,
) {
	ctx, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceSetPushRegistrationProcedure, held)
	if err != nil {
		return "", nil, err
	}
	res, err := s.SetPushRegistration(ctx, apiv1server.SetPushRegistrationRequest{
		Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: token, Login: reference,
		Challenge: sensitive.NewSecret(challenge),
	})
	return session.ReadCaller(ctx).Device, res, err
}

// setAPNsRegistration is setRegistration's twin, not a gateway parameter of it: a helper taking a generated enum and
// answering a generated message is a hand mapper (tools/lint/mappers).
func setAPNsRegistration(ctx context.Context, s *Service, held, token, reference, challenge string) (
	string, *apiv1.SetPushRegistrationResponse, error,
) {
	ctx, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceSetPushRegistrationProcedure, held)
	if err != nil {
		return "", nil, err
	}
	res, err := s.SetPushRegistration(ctx, apiv1server.SetPushRegistrationRequest{
		Gateway: apiv1.PushGateway_PUSH_GATEWAY_APNS, Token: token, Login: reference,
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
// challenge, then the challenge echoed, naming linked account. It returns the device's id and the linked account's
// endpoint.
func prove(ctx context.Context, t *testing.T, s *Service, client *http.Client, held, token, reference string) (
	string, string, error,
) {
	if _, res, err := setRegistration(ctx, s, held, token, reference, ""); err != nil || res.GetProven() || res.GetEndpoint() != "" {
		t.Fatalf("the first call = %v, %v; want unproven, with no endpoint", res, err)
	}
	device, res, err := setRegistration(ctx, s, held, token, reference, readChallenge(t, client, token))
	if err == nil && !res.GetProven() {
		t.Fatalf("the echo = %v; want proven", res)
	}
	return device, res.GetEndpoint(), err
}

// parseSecret returns the secret of an endpoint the server gave, or fails the test.
func parseSecret(t *testing.T, pushURL string) string {
	secret, ok := strings.CutPrefix(pushURL, publicURL+push.Path)
	if !ok || len(secret) != base64.RawURLEncoding.EncodedLen(tokenBytes) || strings.Contains(secret, "/") {
		t.Errorf("an endpoint is %q, want the server's push route and a secret of tokenBytes", pushURL)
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
		f := controlFile.Open(t)
		s, fcm := startRinging(t, f, log, firebase.AnswerDelivered())
		ctx := t.Context()
		held, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		if _, res, err := setRegistration(ctx, s, held, "fcm-1", "ref-a", ""); err != nil || res.GetProven() {
			t.Fatalf("the first call = %v, %v; want unproven", res, err)
		}
		if n, err := countRows(f, "push_registrations", "1"); err != nil || n != 0 {
			t.Fatalf("an unproven call left %d registrations, %v; want none", n, err)
		}
		device, first, err := setRegistration(ctx, s, held, "fcm-1", "ref-a", readChallenge(t, fcm, "fcm-1"))
		if err != nil || !first.GetProven() {
			t.Fatalf("the echo = %v, %v; want proven", first, err)
		}
		_, again, err := setRegistration(ctx, s, held, "fcm-1", "ref-a", "")
		if err != nil || !again.GetProven() {
			t.Fatalf("a call on the proven token = %v, %v; want proven, with no challenge", again, err)
		}
		_, other, err := setRegistration(ctx, s, held, "fcm-1", "ref-b", "")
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
		f := controlFile.Open(t)
		s, fcm := startRinging(t, f, log, firebase.AnswerDelivered(), firebase.AnswerDelivered(), firebase.AnswerDelivered(), firebase.AnswerDelivered())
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
		oldID, _, err := prove(ctx, t, s, fcm, old, "fcm-1", "ref-a")
		if err != nil {
			t.Fatal(err)
		}
		before, err := dump(f)
		if err != nil {
			t.Fatal(err)
		}
		if _, res, err := setRegistration(ctx, s, eve, "fcm-1", "ref-e", "not the challenge"); err == nil ||
			connect.CodeOf(err) != connect.CodeFailedPrecondition || res != nil {
			t.Fatalf("eve echoing a challenge she was not sent = %v, %v; want FailedPrecondition", res, err)
		}
		if after, err := dump(f); err != nil || after != before {
			t.Errorf("the refused call changed control.db, %v:\n%s\nwant\n%s", err, after, before)
		}
		restoredID, _, err := prove(ctx, t, s, fcm, restored, "fcm-1", "ref-a")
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
		eveID, _, err := prove(ctx, t, s, fcm, eve, "fcm-2", "ref-e")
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
		f := controlFile.Open(t)
		s, fcm := startRinging(t, f, log, firebase.AnswerDelivered(), firebase.AnswerDelivered(), firebase.AnswerDelivered())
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
				s, fcm := startRinging(t, controlFile.Open(t), log, firebase.AnswerDelivered(), firebase.AnswerDelivered())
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

// keepLinkedAccounts calls KeepLinkedAccounts as the device whose session token is held, listing references.
func keepLinkedAccounts(ctx context.Context, s *Service, held string, references ...string) error {
	ctx, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceKeepLinkedAccountsProcedure, held)
	if err != nil {
		return err
	}
	_, err = s.KeepLinkedAccounts(ctx, apiv1server.KeepLinkedAccountsRequest{References: references})
	return err
}

// countEndpoint returns how many endpoints device keeps whose secret is the one pushURL names, which is 1 or 0.
func countEndpoint(t *testing.T, f *database.File, device, pushURL string) int {
	n, err := countRows(f, "push_linked_accounts", "device_id = ? AND secret = ?", device,
		digest.Sum(digest.PushSecret, parseSecret(t, pushURL)))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// A device at linkedMax endpoints is refused one more linked account with ResourceExhausted, and no endpoint is
// evicted for it. A kept linked account still gets a new endpoint, a token change at the cap still takes the token
// with the refusal, and KeepLinkedAccounts frees a slot for the one more.
func TestADeviceAtLinkedMaxRefusesANewLinkedAccount(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := controlFile.Open(t)
		s, fcm := startRinging(t, f, log, firebase.AnswerDelivered(), firebase.AnswerDelivered())
		ctx := t.Context()
		held, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		references := make([]string, linkedMax)
		for i := range references {
			references[i] = "ref-" + strconv.Itoa(i)
		}
		device, first, err := prove(ctx, t, s, fcm, held, "fcm-1", references[0])
		if err != nil {
			t.Fatal(err)
		}
		endpoints := map[string]string{references[0]: first}
		for _, reference := range references[1:] {
			_, res, err := setRegistration(ctx, s, held, "fcm-1", reference, "")
			if err != nil || !res.GetProven() || res.GetEndpoint() == "" {
				t.Fatalf("setting %s = %v, %v; want proven, with an endpoint", reference, res, err)
			}
			endpoints[reference] = res.GetEndpoint()
		}
		before, err := dump(f)
		if err != nil {
			t.Fatal(err)
		}
		if _, res, err := setRegistration(ctx, s, held, "fcm-1", "ref-more", ""); connect.CodeOf(err) != connect.CodeResourceExhausted || res != nil {
			t.Fatalf("setting one more = %v, %v; want ResourceExhausted", res, err)
		}
		if after, err := dump(f); err != nil || after != before {
			t.Errorf("the refused call changed control.db, %v:\n%s\nwant\n%s", err, after, before)
		}
		time.Sleep(push.Pace) // a device's challenges are paced
		if _, res, err := prove(ctx, t, s, fcm, held, "fcm-2", "ref-more"); connect.CodeOf(err) != connect.CodeResourceExhausted || res != "" {
			t.Fatalf("a changed token's echo naming one more = %q, %v; want ResourceExhausted", res, err)
		}
		if n, err := countRows(f, "push_registrations", "device_id = ? AND token = ?", device, "fcm-2"); err != nil || n != 1 {
			t.Errorf("the device holds the changed token %d times, %v; want once, though the endpoint was refused", n, err)
		}
		for reference, pushURL := range endpoints {
			if n := countEndpoint(t, f, device, pushURL); n != 1 {
				t.Errorf("%s's endpoint is kept %d times; want kept, since a refusal evicts none", reference, n)
			}
		}
		_, res, err := setRegistration(ctx, s, held, "fcm-2", references[2], "")
		if err != nil || res.GetEndpoint() == "" || res.GetEndpoint() == endpoints[references[2]] {
			t.Fatalf("setting a kept linked account at the cap = %v, %v; want a new endpoint", res, err)
		}
		if n, err := countRows(f, "push_linked_accounts", "device_id = ?", device); err != nil || n != linkedMax {
			t.Errorf("the device keeps %d endpoints, %v; want %d", n, err, linkedMax)
		}
		if err := keepLinkedAccounts(ctx, s, held, references[:linkedMax-1]...); err != nil {
			t.Fatal(err)
		}
		if _, res, err := setRegistration(ctx, s, held, "fcm-2", "ref-more", ""); err != nil || res.GetEndpoint() == "" {
			t.Errorf("setting one more after a slot was freed = %v, %v; want an endpoint", res, err)
		}
	})
}

// KeepLinkedAccounts deletes the calling device's endpoints of every linked account it omits, and no row of another
// device, of the same reference too. An empty list deletes every endpoint of the device but not its registration, and
// a reference the device lists but holds no endpoint for creates none.
func TestKeepLinkedAccountsDeletesOnlyTheCallingDevicesUnlistedEndpoints(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := controlFile.Open(t)
		s, fcm := startRinging(t, f, log, firebase.AnswerDelivered(), firebase.AnswerDelivered())
		ctx := t.Context()
		ana, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		eve, err := signIn(ctx, s, "eve", 2)
		if err != nil {
			t.Fatal(err)
		}
		anaDevice, first, err := prove(ctx, t, s, fcm, ana, "fcm-1", "ref-a")
		if err != nil {
			t.Fatal(err)
		}
		endpoints := map[string]string{"ref-a": first}
		for _, reference := range []string{"ref-b", "ref-c"} {
			_, res, err := setRegistration(ctx, s, ana, "fcm-1", reference, "")
			if err != nil {
				t.Fatal(err)
			}
			endpoints[reference] = res.GetEndpoint()
		}
		eveDevice, eveEndpoint, err := prove(ctx, t, s, fcm, eve, "fcm-2", "ref-c")
		if err != nil {
			t.Fatal(err)
		}
		if err := keepLinkedAccounts(ctx, s, ana, "ref-a", "ref-b", "ref-never-set"); err != nil {
			t.Fatal(err)
		}
		for reference, want := range map[string]int{"ref-a": 1, "ref-b": 1, "ref-c": 0} {
			if n := countEndpoint(t, f, anaDevice, endpoints[reference]); n != want {
				t.Errorf("%s's endpoint is kept %d times, want %d", reference, n, want)
			}
		}
		if n, err := countRows(f, "push_linked_accounts", "device_id = ?", anaDevice); err != nil || n != 2 {
			t.Errorf("the calling device keeps %d endpoints, %v; want 2", n, err)
		}
		if n := countEndpoint(t, f, eveDevice, eveEndpoint); n != 1 {
			t.Errorf("the other device's endpoint of the dropped reference is kept %d times, want 1", n)
		}
		if err := keepLinkedAccounts(ctx, s, ana); err != nil {
			t.Fatal(err)
		}
		if n, err := countRows(f, "push_linked_accounts", "device_id = ?", anaDevice); err != nil || n != 0 {
			t.Errorf("after an empty list the calling device keeps %d endpoints, %v; want none", n, err)
		}
		if n, err := countRows(f, "push_registrations", "device_id = ?", anaDevice); err != nil || n != 1 {
			t.Errorf("after an empty list the calling device keeps %d registrations, %v; want its registration", n, err)
		}
		if n := countEndpoint(t, f, eveDevice, eveEndpoint); n != 1 {
			t.Errorf("the other device's endpoint is kept %d times after an empty list, want 1", n)
		}
	})
}

// A token the gateway refuses, or of a gateway the server rings nothing through, is refused with FailedPrecondition,
// and the device may call again at once.
func TestATokenNoGatewayTakesIsRefused(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := controlFile.Open(t)
		s, _ := startRinging(t, f, log, firebase.ExpectSend(http.StatusNotFound, firebase.Unregistered), firebase.AnswerDelivered())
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
		apns, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceSetPushRegistrationProcedure, held)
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
				s, _ := startRinging(t, controlFile.Open(t), log, firebase.ExpectSend(tc.status, tc.body))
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

// An APNs token is proven as an FCM token is: the first call sends it a challenge, in the background, and the echo
// sets the registration and gives the linked account its endpoint.
func TestAnAPNsTokenIsProvenByABackgroundChallenge(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := controlFile.Open(t)
		sender, client := apple.New(t,
			apple.ExpectRing("apns-1", apple.Form{PushType: "background", Priority: "5", Expiration: "0"}))
		s := buildServiceWaitingOn(f, log, (&bucket.Landing{}).Wait, push.Gateways{APNs: sender})
		ctx := t.Context()
		held, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		if _, res, err := setAPNsRegistration(ctx, s, held, "apns-1", "ref-a", ""); err != nil || res.GetProven() {
			t.Fatalf("the first call = %v, %v; want unproven", res, err)
		}
		rung := apple.ReadRings(t, client)
		if len(rung) != 1 || rung[0].Doorbell.GetChallenge() == "" || rung[0].Doorbell.GetLogin() != "" {
			t.Fatalf("APNs rang %+v, want one challenge naming no linked account", rung)
		}
		device, res, err := setAPNsRegistration(ctx, s, held, "apns-1", "ref-a", rung[0].Doorbell.GetChallenge())
		if err != nil || !res.GetProven() {
			t.Fatalf("the echo = %v, %v; want proven", res, err)
		}
		parseSecret(t, res.GetEndpoint())
		if n, err := countRows(f, "push_registrations", "device_id = ? AND gateway = ?", device, apiv1.PushGateway_PUSH_GATEWAY_APNS); err != nil || n != 1 {
			t.Errorf("the device has %d APNs registrations, %v; want one", n, err)
		}
	})
}

// A challenge APNs refuses for the token is refused with FailedPrecondition: a token no install takes, or another
// app's. Any other refusal is the server's to retry, and no refusal quotes the answer.
func TestAChallengeAPNsRefusesIsRefused(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		status int
		body   string
		want   connect.Code
	}{
		"unregistered":        {http.StatusGone, `{"reason":"Unregistered","x":"` + sink.Sentinel + `"}`, connect.CodeFailedPrecondition},
		"a bad device token":  {http.StatusBadRequest, apple.BadDeviceToken, connect.CodeFailedPrecondition},
		"another app's token": {http.StatusBadRequest, `{"reason":"DeviceTokenNotForTopic"}`, connect.CodeFailedPrecondition},
		"APNs down":           {http.StatusServiceUnavailable, sink.Sentinel, connect.CodeUnknown},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := sink.New(t)
				sender, _ := apple.New(t, apple.ExpectSend("apns-1", tc.status, tc.body))
				s := buildServiceWaitingOn(controlFile.Open(t), log, (&bucket.Landing{}).Wait, push.Gateways{APNs: sender})
				ctx := t.Context()
				held, err := signIn(ctx, s, "ana", 1)
				if err != nil {
					t.Fatal(err)
				}
				_, res, err := setAPNsRegistration(ctx, s, held, "apns-1", "", "")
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
		f := controlFile.Open(t)
		s, fcm := startRinging(t, f, log, firebase.AnswerDelivered())
		ctx := t.Context()
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		lost, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		lostID, res, err := setRegistration(ctx, s, lost, "fcm-lost", "ref-a", "")
		if err != nil || res.GetProven() {
			t.Fatalf("the first call = %v, %v; want unproven", res, err)
		}
		challenge := readChallenge(t, fcm, "fcm-lost")
		phoneCtx, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceRevokeProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		lostCtx, err := endpoint.Admit(ctx, s.control, apiv1connect.DeviceServiceSetPushRegistrationProcedure, lost)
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
				Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: "fcm-lost", Login: "ref-a",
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
