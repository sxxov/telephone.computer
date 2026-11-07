package identity_test

import (
	"context"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"connectrpc.com/connect"

	"telephone.computer/server/api/apitest"
	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/idtoken"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/logging"
	"telephone.computer/server/replica/replicatest"
	"telephone.computer/server/store"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sensitive"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/sqltx"
)

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

// devKey signs the tests' dev tokens: the sentinel, so a key that reaches an answer or the log fails the test.
var devKey = []byte(logtest.Sentinel)

// devIdentity is the dev provider, configured with devKey.
var devIdentity = config.Identity{DevKey: sensitive.NewSecret(string(devKey))}

// publicURL is the tests' server as devices reach it, with no path, as config.Load keeps it.
const publicURL = "https://server.test"

// serve returns identity over f, offering the dev provider, logging to log, over a bucket that holds every write at
// once.
func serve(f *sqltx.File, log io.Writer) *identity.Service {
	return serveLanding(f, log, (&replicatest.Landing{}).Landed)
}

// serveLanding is serve, waiting on landed for the bucket.
func serveLanding(f *sqltx.File, log io.Writer, landed func(context.Context) error) *identity.Service {
	logger := logging.New(log)
	return identity.New(f, idtoken.New(devIdentity, time.Time{}, nil, logger), landed, publicURL, logger)
}

// signInAs is the request of a device signing in as the dev account subject, with nonce. The subject holds the
// sentinel, so a token quoted anywhere, in any encoding, fails the test.
func signInAs(subject, nonce string) (apiv1server.SignInRequest, error) {
	token, err := idtoken.SignDev(devKey, subject+logtest.Sentinel, nonce, time.Now())
	return apiv1server.SignInRequest{
		Provider: apiv1.Provider_PROVIDER_DEV, IdToken: sensitive.NewSecret(token), Nonce: sensitive.NewSecret(nonce),
		Device: apiv1server.DeviceDescription{Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1"},
	}, err
}

// nonce is the n-th nonce a device makes.
func nonce(n int) string { return fmt.Sprintf("nonce-%022d", n) }

// signIn signs a device in as subject and returns its session.
func signIn(ctx context.Context, s *identity.Service, subject string, n int) (string, error) {
	req, err := signInAs(subject, nonce(n))
	if err != nil {
		return "", err
	}
	res, err := s.SignIn(ctx, req)
	if err != nil {
		return "", err
	}
	return res.GetSessionToken(), nil
}

// devices lists the devices of the user whose session token is held, with the current one marked.
func devices(ctx context.Context, s *identity.Service, held string) ([]*apiv1.Device, error) {
	ctx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, held)
	if err != nil {
		return nil, err
	}
	res, err := s.List(ctx, apiv1server.DeviceServiceListRequest{})
	return res.GetDevices(), err
}

// dump is every row of the identity tables in f as text.
func dump(f *sqltx.File) (string, error) {
	var b strings.Builder
	err := f.Read(context.Background(), func(tx *sql.Tx) error {
		for _, table := range []string{"users", "devices", "push_registrations", "sign_in_nonces"} {
			if err := dumpTable(&b, tx, table); err != nil {
				return err
			}
		}
		return nil
	})
	return b.String(), err
}

// dumpTable writes table's rows to b, a line each.
func dumpTable(b *strings.Builder, tx *sql.Tx, table string) error {
	rows, err := tx.Query("SELECT * FROM " + table)
	if err != nil {
		return err
	}
	cols, err := rows.Columns()
	if err != nil {
		return errors.Join(err, rows.Close())
	}
	for rows.Next() {
		values := make([]any, len(cols))
		for i := range values {
			values[i] = new(any)
		}
		if err := rows.Scan(values...); err != nil {
			return errors.Join(err, rows.Close())
		}
		fmt.Fprintf(b, "%s:", table)
		for _, v := range values {
			fmt.Fprintf(b, " %v", *v.(*any))
		}
		b.WriteString("\n")
	}
	return errors.Join(rows.Err(), rows.Close())
}

// register sets the FCM token of the device whose session token is held, and returns the device's id and its new
// endpoint.
func register(ctx context.Context, s *identity.Service, held, token string) (device, endpoint string, err error) {
	ctx, err = apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceSetPushRegistrationProcedure, held)
	if err != nil {
		return "", "", err
	}
	res, err := s.SetPushRegistration(ctx, apiv1server.SetPushRegistrationRequest{
		Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: token,
	})
	return session.CallerOf(ctx).Device, res.GetEndpoint(), err
}

// count is how many rows of table in f match where.
func count(f *sqltx.File, table, where string, args ...any) (n int, err error) {
	err = f.Read(context.Background(), func(tx *sql.Tx) error {
		return tx.QueryRow("SELECT count(*) FROM "+table+" WHERE "+where, args...).Scan(&n)
	})
	return n, err
}

// A sign-in starts a session bound to a new device of the person the token names: the same person's second sign-in
// adds a device to the same user, and another person gets a user of their own. control.db keeps neither the session
// nor the provider's account id, only their digests.
func TestSignInStartsASessionBoundToANewDevice(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		s := serve(f, log)
		ctx := t.Context()
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Minute)
		tablet, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		other, err := signIn(ctx, s, "ben", 3)
		if err != nil {
			t.Fatal(err)
		}
		listed, err := devices(ctx, s, tablet)
		if err != nil || len(listed) != 2 {
			t.Fatalf("ana's devices = %v, %v; want her two", listed, err)
		}
		if listed[0].GetCurrent() || !listed[1].GetCurrent() || !listed[0].GetSignedInAt().AsTime().Before(listed[1].GetSignedInAt().AsTime()) {
			t.Errorf("ana's devices = %v, want the phone, then the tablet calling", listed)
		}
		if d := listed[0].GetDescription(); d.GetPlatform() != apiv1.Platform_PLATFORM_IOS || d.GetModel() != "iPhone18,1" {
			t.Errorf("the phone is described as %v, want as it signed in", d)
		}
		mine, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		theirs, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, other)
		if err != nil {
			t.Fatal(err)
		}
		if a, b := session.CallerOf(mine), session.CallerOf(theirs); a.User == b.User || a.Device == listed[1].GetId() {
			t.Errorf("ana's phone runs as %+v and ben as %+v, want two users, and ana's phone as itself", a, b)
		}
		if listed, err := devices(ctx, s, other); err != nil || len(listed) != 1 || !listed[0].GetCurrent() {
			t.Errorf("ben's devices = %v, %v; want his one", listed, err)
		}
		rows, err := dump(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, secret := range []string{phone, tablet, other} {
			if strings.Contains(rows, secret) {
				t.Errorf("control.db holds a session:\n%s", rows)
			}
		}
		if form, holds := logtest.Holds(rows); holds {
			t.Errorf("control.db holds the provider's account id, %s:\n%s", form, rows)
		}
	})
}

// Each token signs in once: of two sign-ins racing with one token, one starts a session and the other is refused, as
// are a later copy of the token and another token carrying its nonce.
func TestATokenSignsInOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		s := serve(f, log)
		req, err := signInAs("ana", nonce(1))
		if err != nil {
			t.Fatal(err)
		}
		var mu sync.Mutex
		var signedIn, refused int
		var racers sync.WaitGroup
		for range 2 {
			racers.Go(func() {
				_, err := s.SignIn(t.Context(), req)
				mu.Lock()
				defer mu.Unlock()
				switch {
				case err == nil:
					signedIn++
				case connect.CodeOf(err) == connect.CodeUnauthenticated && strings.Contains(err.Error(), "signed in already"):
					refused++
				default:
					t.Errorf("a racing sign-in = %v", err)
				}
			})
		}
		racers.Wait()
		if signedIn != 1 || refused != 1 {
			t.Fatalf("two sign-ins with one token: %d signed in and %d refused, want one each", signedIn, refused)
		}
		again, err := signInAs("ben", nonce(1))
		if err != nil {
			t.Fatal(err)
		}
		for name, req := range map[string]apiv1server.SignInRequest{"a copy": req, "another token with its nonce": again} {
			if _, err := s.SignIn(t.Context(), req); connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Errorf("%s = %v, want Unauthenticated", name, err)
			}
		}
		if n, err := count(f, "devices", "1"); err != nil || n != 1 {
			t.Errorf("control.db holds %d devices, %v; want 1", n, err)
		}
	})
}

// A nonce is kept until no token carrying it could pass, then forgotten at a later sign-in.
func TestANonceIsForgottenOnceNoTokenCouldCarryIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := control.Open(t)
		s := serve(f, logtest.New(t))
		if _, err := signIn(t.Context(), s, "ana", 1); err != nil {
			t.Fatal(err)
		}
		time.Sleep(idtoken.MaxAge) // the dev token expires MaxAge after it is issued, and its nonce with it
		if _, err := signIn(t.Context(), s, "ana", 2); err != nil {
			t.Fatal(err)
		}
		if n, err := count(f, "sign_in_nonces", "1"); err != nil || n != 2 {
			t.Fatalf("control.db holds %d nonces, %v; want both, the first until its last instant", n, err)
		}
		time.Sleep(time.Millisecond)
		if _, err := signIn(t.Context(), s, "ana", 3); err != nil {
			t.Fatal(err)
		}
		if n, err := count(f, "sign_in_nonces", "1"); err != nil || n != 2 {
			t.Fatalf("control.db holds %d nonces, %v; want the last two", n, err)
		}
	})
}

// A used token replayed at its last valid instant never signs in, though it waits for the writer beside a sign-in a
// second later, which forgets the nonces past their time: whichever commits first, the replay finds its nonce taken
// or itself past its time. The writer goes to a waiter at random, so the race runs many times.
func TestAReplayWaitingBesideALaterSignInStaysRefused(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := control.Open(t)
		s := serve(f, logtest.New(t))
		ctx := t.Context()
		for trial := range 20 {
			used, err := signInAs("ana", nonce(2*trial))
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.SignIn(ctx, used); err != nil {
				t.Fatal(err)
			}
			time.Sleep(idtoken.MaxAge) // the token's last valid instant
			release := make(chan struct{})
			var racers sync.WaitGroup
			racers.Go(func() { // holds the writer until both sign-ins wait for it
				if err := f.Write(ctx, func(*sql.Tx) error { <-release; return nil }); err != nil {
					t.Error(err)
				}
			})
			synctest.Wait()
			var replayed error
			racers.Go(func() { _, replayed = s.SignIn(ctx, used) })
			synctest.Wait()
			time.Sleep(time.Second)
			later, err := signInAs("ben", nonce(2*trial+1))
			if err != nil {
				t.Fatal(err)
			}
			racers.Go(func() {
				if _, err := s.SignIn(ctx, later); err != nil {
					t.Errorf("trial %d: the later sign-in = %v", trial, err)
				}
			})
			synctest.Wait()
			close(release)
			racers.Wait()
			if connect.CodeOf(replayed) != connect.CodeUnauthenticated {
				t.Fatalf("trial %d: the replay = %v, want Unauthenticated", trial, replayed)
			}
		}
	})
}

// A token that does not pass is refused with Unauthenticated naming the check, and the provider's keys out of reach
// answer Unavailable, saying when to retry. Neither the answer nor the log quotes the token.
func TestSignInRefusesATokenThatDoesNotPass(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		change func(*apiv1server.SignInRequest)
		code   connect.Code
		says   string
	}{
		"another device's nonce": {func(r *apiv1server.SignInRequest) { r.Nonce = sensitive.NewSecret(nonce(9)) },
			connect.CodeUnauthenticated, "does not carry the digest of the nonce"},
		"a token signed with another key": {func(r *apiv1server.SignInRequest) {
			token := sensitive.RevealSecret(r.IdToken)
			r.IdToken = sensitive.NewSecret(token[:strings.LastIndexByte(token, '.')] + ".c2lnbmVkIGVsc2V3aGVyZQ")
		}, connect.CodeUnauthenticated, "signature does not verify"},
		"a provider the server does not offer": {func(r *apiv1server.SignInRequest) {
			r.Provider = apiv1.Provider_PROVIDER_APPLE
		}, connect.CodeUnauthenticated, "does not offer that provider"},
		"Google's keys out of reach": {func(r *apiv1server.SignInRequest) {
			// The dev token's claims under Google's algorithm, so the check needs Google's keys.
			header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"RS256","kid":"k1"}`))
			token := sensitive.RevealSecret(r.IdToken)
			r.Provider, r.IdToken = apiv1.Provider_PROVIDER_GOOGLE, sensitive.NewSecret(header+token[strings.IndexByte(token, '.'):])
		}, connect.CodeUnavailable, "sign in again in a minute"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				log := logtest.New(t)
				f := control.Open(t)
				google := httpstub.New(t)
				if tc.code == connect.CodeUnavailable {
					google = httpstub.New(t, httpstub.Exchange{
						Request:  httpstub.Request{Method: http.MethodGet, URL: idtoken.GoogleKeys},
						Response: httpstub.Response{Status: http.StatusBadGateway},
					})
				}
				logger := logging.New(log)
				offered := devIdentity
				offered.Google = []string{"client-1"}
				tokens := idtoken.New(offered, time.Time{}, google, logger)
				s := identity.New(f, tokens, func(context.Context) error { return nil }, publicURL, logger)
				req, err := signInAs("ana", nonce(1))
				if err != nil {
					t.Fatal(err)
				}
				tc.change(&req)
				_, err = s.SignIn(t.Context(), req)
				if connect.CodeOf(err) != tc.code || !strings.Contains(err.Error(), tc.says) {
					t.Fatalf("SignIn = %v, want %v saying %q", err, tc.code, tc.says)
				}
				if form, holds := logtest.Holds(err.Error()); holds {
					t.Errorf("the answer quotes the token, %s: %v", form, err)
				}
				if n, err := count(f, "devices", "1"); err != nil || n != 0 {
					t.Errorf("control.db holds %d devices, %v; want none", n, err)
				}
			})
		})
	}
}

// A session that signed out is refused at the gate at once, as one never issued (session's own test has the rest),
// while the same user's other session stays live. The refusal quotes neither.
func TestASessionThatSignedOutIsRefusedAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		s := serve(f, log)
		ctx := t.Context()
		live, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		gone, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		out, err := apitest.Admitted(ctx, s.Control(), apiv1connect.AuthServiceSignOutProcedure, gone)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.SignOut(out, apiv1server.SignOutRequest{}); err != nil {
			t.Fatal(err)
		}
		_, err = apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, gone)
		if !errors.Is(err, session.ErrSignIn) {
			t.Errorf("a session that signed out = %v, want %v", err, session.ErrSignIn)
		}
		if form, holds := logtest.Holds(err.Error()); holds || strings.Contains(err.Error(), gone) {
			t.Errorf("the refusal quotes the session %s: %v", form, err)
		}
		if _, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, live); err != nil {
			t.Errorf("the other session = %v, want it admitted", err)
		}
	})
}

// Revoking a device signs it out at once, its push registration with it. Revoking it again succeeds, and a device
// that is another user's is out of reach: revoking it changes nothing.
func TestRevokeSignsADeviceOutAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		s := serve(f, log)
		ctx := t.Context()
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		lost, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		ben, err := signIn(ctx, s, "ben", 3)
		if err != nil {
			t.Fatal(err)
		}
		lostCtx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceSetPushRegistrationProcedure, lost)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.SetPushRegistration(lostCtx, apiv1server.SetPushRegistrationRequest{
			Gateway: apiv1.PushGateway_PUSH_GATEWAY_APNS, Token: "apns-lost",
		}); err != nil {
			t.Fatal(err)
		}
		lostID := session.CallerOf(lostCtx).Device

		benCtx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceRevokeProcedure, ben)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.Revoke(benCtx, apiv1server.DeviceServiceRevokeRequest{DeviceId: lostID}); err != nil {
			t.Fatalf("revoking another user's device = %v, want it to succeed and change nothing", err)
		}
		if _, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, lost); err != nil {
			t.Fatalf("another user revoked ana's device: %v", err)
		}
		phoneCtx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceRevokeProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		for range 2 {
			if _, err := s.Revoke(phoneCtx, apiv1server.DeviceServiceRevokeRequest{DeviceId: lostID}); err != nil {
				t.Fatalf("Revoke = %v", err)
			}
		}
		_, err = apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, lost)
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Errorf("the revoked device's next call = %v, want Unauthenticated", err)
		}
		if listed, err := devices(ctx, s, phone); err != nil || len(listed) != 1 || !listed[0].GetCurrent() {
			t.Errorf("ana's devices = %v, %v; want the phone alone", listed, err)
		}
		if n, err := count(f, "push_registrations", "device_id = ?", lostID); err != nil || n != 0 {
			t.Errorf("the revoked device keeps %d push registrations, %v; want none", n, err)
		}
	})
}

// Revoke and SignOut end the session at their commit, then answer only once the bucket holds that. A bucket that has
// not caught up answers the wait's refusal while the change stands, and revoking again waits again.
func TestARevocationAnswersOnceTheBucketHoldsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		ctx := t.Context()
		var (
			landing  replicatest.Landing
			sessions []string // whose sessions must be refused while the call waits
		)
		s := serveLanding(f, log, landing.Landed)
		landing.During(func() {
			for _, gone := range sessions {
				_, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, gone)
				if !errors.Is(err, session.ErrSignIn) {
					t.Errorf("while the call waits for the bucket, its session = %v; want refused from the commit on", err)
				}
			}
		})
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		lost, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		laptop, err := signIn(ctx, s, "ana", 3)
		if err != nil {
			t.Fatal(err)
		}
		lostCtx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, lost)
		if err != nil {
			t.Fatal(err)
		}
		phoneCtx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceRevokeProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		sessions = []string{lost}
		landing.Answer(connect.NewError(connect.CodeUnavailable, errors.New("not landed")))
		revoke := apiv1server.DeviceServiceRevokeRequest{DeviceId: session.CallerOf(lostCtx).Device}
		if _, err := s.Revoke(phoneCtx, revoke); connect.CodeOf(err) != connect.CodeUnavailable || landing.Calls() != 1 {
			t.Fatalf("Revoke while the bucket lags = %v after %d waits; want the wait's Unavailable after one", err,
				landing.Calls())
		}
		landing.Answer(nil)
		if _, err := s.Revoke(phoneCtx, revoke); err != nil || landing.Calls() != 2 {
			t.Fatalf("revoking again = %v after %d waits; want it to wait again, and answer", err, landing.Calls())
		}
		out, err := apitest.Admitted(ctx, s.Control(), apiv1connect.AuthServiceSignOutProcedure, laptop)
		if err != nil {
			t.Fatal(err)
		}
		sessions = []string{laptop}
		if _, err := s.SignOut(out, apiv1server.SignOutRequest{}); err != nil || landing.Calls() != 3 {
			t.Errorf("SignOut = %v after %d waits; want an answer after its own", err, landing.Calls())
		}
	})
}

// A device revoked while it sets its push registration keeps none: whichever write commits first, the registration
// goes with the device, or is refused for want of one.
func TestARevokeRacingAPushRegistrationLeavesNone(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		s := serve(f, log)
		ctx := t.Context()
		phone, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		lost, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		phoneCtx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceRevokeProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		lostCtx, err := apitest.Admitted(ctx, s.Control(), apiv1connect.DeviceServiceSetPushRegistrationProcedure, lost)
		if err != nil {
			t.Fatal(err)
		}
		lostID := session.CallerOf(lostCtx).Device
		var racers sync.WaitGroup
		racers.Go(func() {
			if _, err := s.Revoke(phoneCtx, apiv1server.DeviceServiceRevokeRequest{DeviceId: lostID}); err != nil {
				t.Errorf("Revoke = %v", err)
			}
		})
		racers.Go(func() {
			_, err := s.SetPushRegistration(lostCtx, apiv1server.SetPushRegistrationRequest{
				Gateway: apiv1.PushGateway_PUSH_GATEWAY_FCM, Token: "fcm-lost",
			})
			if err != nil && connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Errorf("SetPushRegistration = %v, want success or Unauthenticated", err)
			}
		})
		racers.Wait()
		if n, err := count(f, "push_registrations", "1"); err != nil || n != 0 {
			t.Errorf("control.db keeps %d push registrations, %v; want none", n, err)
		}
	})
}

// A gateway token rings one device, the last to set it, and each call gives a new endpoint whose secret control.db
// keeps only as a digest.
func TestAPushTokenRingsTheLastDeviceToSetIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		s := serve(f, log)
		ctx := t.Context()
		old, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		restored, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		oldID, first, err := register(ctx, s, old, "fcm-1")
		if err != nil {
			t.Fatal(err)
		}
		_, second, err := register(ctx, s, old, "fcm-1")
		if err != nil {
			t.Fatal(err)
		}
		newID, third, err := register(ctx, s, restored, "fcm-1")
		if err != nil {
			t.Fatal(err)
		}
		var secrets []string
		for _, endpoint := range []string{first, second, third} {
			secret, ok := strings.CutPrefix(endpoint, publicURL+identity.PushRoute)
			if !ok || len(secret) != base64.RawURLEncoding.EncodedLen(identity.TokenBytes) || strings.Contains(secret, "/") {
				t.Errorf("an endpoint is %q, want the server's push route and a secret of TokenBytes", endpoint)
			}
			secrets = append(secrets, secret)
		}
		if first == second || second == third {
			t.Errorf("endpoints %q, %q, %q; want a new one each call", first, second, third)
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
		if n, err := count(f, "push_registrations", "device_id = ?", oldID); err != nil || n != 0 {
			t.Errorf("the old device keeps %d registrations, %v; want its token gone to the new one", n, err)
		}
		if n, err := count(f, "push_registrations", "device_id = ? AND token = 'fcm-1'", newID); err != nil || n != 1 {
			t.Errorf("the new device has %d registrations of the token, %v; want 1", n, err)
		}
	})
}

// A gateway token another user's device holds stays there: whoever sends it may not hold the phone it rings, so the
// call is refused with FailedPrecondition and changes nothing. Once its holder signs out, the token is free.
func TestAPushTokenIsNotTakenFromAnotherUser(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		s := serve(f, log)
		ctx := t.Context()
		ana, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		eve, err := signIn(ctx, s, "eve", 2)
		if err != nil {
			t.Fatal(err)
		}
		anaID, _, err := register(ctx, s, ana, "fcm-ana")
		if err != nil {
			t.Fatal(err)
		}
		before, err := dump(f)
		if err != nil {
			t.Fatal(err)
		}
		_, _, err = register(ctx, s, eve, "fcm-ana")
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || !strings.Contains(err.Error(), "sign that account out") {
			t.Fatalf("eve setting ana's token = %v, want FailedPrecondition saying how to free it", err)
		}
		if after, err := dump(f); err != nil || after != before {
			t.Errorf("the refused call changed control.db, %v:\n%s\nwant\n%s", err, after, before)
		}
		if n, err := count(f, "push_registrations", "device_id = ? AND token = 'fcm-ana'", anaID); err != nil || n != 1 {
			t.Errorf("ana's device keeps %d registrations of her token, %v; want 1", n, err)
		}
		out, err := apitest.Admitted(ctx, s.Control(), apiv1connect.AuthServiceSignOutProcedure, ana)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.SignOut(out, apiv1server.SignOutRequest{}); err != nil {
			t.Fatal(err)
		}
		if _, _, err := register(ctx, s, eve, "fcm-ana"); err != nil {
			t.Errorf("eve setting the token once ana signed out = %v, want it set", err)
		}
	})
}

// ReportSetup logs each step that is failing or stuck by its step and state alone, and nothing for the others.
func TestReportSetupLogsTheStepsHeldUp(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		s := serve(f, log)
		held, err := signIn(t.Context(), s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		ctx, err := apitest.Admitted(t.Context(), s.Control(), apiv1connect.DeviceServiceReportSetupProcedure, held)
		if err != nil {
			t.Fatal(err)
		}
		since := time.Now().Add(-time.Minute)
		if _, err := s.ReportSetup(ctx, apiv1server.ReportSetupRequest{Facts: []apiv1server.SetupFact{
			{Step: apiv1.SetupStep_SETUP_STEP_PUSH_REGISTERED, State: apiv1.SetupState_SETUP_STATE_DONE, Since: since},
			{Step: apiv1.SetupStep_SETUP_STEP_CHAT_APP_LINKED, State: apiv1.SetupState_SETUP_STATE_FAILING, Since: since},
			{Step: apiv1.SetupStep_SETUP_STEP_HISTORY_RECEIVED, State: apiv1.SetupState_SETUP_STATE_WORKING, Since: since,
				Stuck: true},
			{Step: apiv1.SetupStep_SETUP_STEP_SPACE_ACTIVE, State: apiv1.SetupState_SETUP_STATE_NEEDS_USER, Since: since},
		}}); err != nil {
			t.Fatal(err)
		}
		logtest.Clean(t, log,
			`"msg":"setup step held up","step":"SETUP_STEP_CHAT_APP_LINKED","state":"SETUP_STATE_FAILING","ms":60000}`,
			`"msg":"setup step held up","step":"SETUP_STEP_HISTORY_RECEIVED","state":"SETUP_STATE_WORKING","ms":60000}`)
		if n := strings.Count(log.String(), "setup step held up"); n != 2 {
			t.Errorf("the log holds %d held-up steps, want 2:\n%s", n, log)
		}
	})
}
