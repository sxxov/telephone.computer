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

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/config"
	"telephone.computer/server/harness/bucket"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/identity"
	"telephone.computer/server/identity/oidc"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/server/store"
	"telephone.computer/shared/database"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/sensitive"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// devKey signs the tests' dev tokens: the sentinel, so a key that reaches an answer or the log fails the test.
var devKey = []byte(sink.Sentinel)

// devIdentity is the dev provider, configured with devKey.
var devIdentity = config.Identity{DevKey: sensitive.NewSecret(string(devKey))}

// publicURL is the tests' server as devices reach it, with no path, as config.Load keeps it.
const publicURL = "https://server.test"

// buildService returns identity over f, offering the dev provider, logging to log, over a bucket that holds every write
// at once. It rings no device: startRinging does.
func buildService(f *database.File, log io.Writer) *identity.Service {
	return buildServiceWaitingOn(f, log, (&bucket.Landing{}).Wait, push.Gateways{})
}

// buildServiceWaitingOn is buildService, waiting on landed for the bucket, and sending challenges through gateways.
func buildServiceWaitingOn(f *database.File, log io.Writer, landed func(context.Context) error,
	gateways push.Gateways,
) *identity.Service {
	logger := logging.New(log)
	return identity.New(f, oidc.New(devIdentity, time.Time{}, nil, logger), landed, publicURL, gateways, logger)
}

// makeSignInRequest makes the request of a device signing in as the dev account subject, with nonce. The subject holds
// the sentinel, so a token quoted anywhere, in any encoding, fails the test.
func makeSignInRequest(subject, nonce string) (apiv1server.SignInRequest, error) {
	token, err := oidc.SignDev(devKey, subject+sink.Sentinel, nonce, time.Now())
	return apiv1server.SignInRequest{
		Provider: apiv1.Provider_PROVIDER_DEV, IdToken: sensitive.NewSecret(token), Nonce: sensitive.NewSecret(nonce),
		Device: apiv1server.DeviceDescription{Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1"},
	}, err
}

// formatNonce formats the n-th nonce a device makes.
func formatNonce(n int) string { return fmt.Sprintf("nonce-%022d", n) }

// signIn signs a device in as subject and returns its session.
func signIn(ctx context.Context, s *identity.Service, subject string, n int) (string, error) {
	req, err := makeSignInRequest(subject, formatNonce(n))
	if err != nil {
		return "", err
	}
	res, err := s.SignIn(ctx, req)
	if err != nil {
		return "", err
	}
	return res.GetSessionToken(), nil
}

// listDevices lists the devices of the user whose session token is held, with the current one marked.
func listDevices(ctx context.Context, s *identity.Service, held string) ([]*apiv1.Device, error) {
	ctx, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, held)
	if err != nil {
		return nil, err
	}
	res, err := s.List(ctx, apiv1server.DeviceServiceListRequest{})
	return res.GetDevices(), err
}

// dump is every row of the identity tables in f as text.
func dump(f *database.File) (string, error) {
	var b strings.Builder
	err := f.Read(context.Background(), func(tx *sql.Tx) error {
		for _, table := range []string{"users", "devices", "push_registrations", "push_logins", "sign_in_nonces"} {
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

// countRows counts how many rows of table in f match where.
func countRows(f *database.File, table, where string, args ...any) (n int, err error) {
	err = f.Read(context.Background(), func(tx *sql.Tx) error {
		return tx.QueryRow("SELECT count(*) FROM "+table+" WHERE "+where, args...).Scan(&n)
	})
	return n, err
}

// readVersion returns the latest state version of the users that where picks, 0 before the first.
func readVersion(f *database.File, where string, args ...any) (v int64, err error) {
	err = f.Read(context.Background(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(context.Background(),
			"SELECT coalesce(max(version), 0) FROM state_versions WHERE "+where, args...).Scan(&v)
	})
	return v, err
}

// A sign-in starts a session bound to a new device of the person the token names: the same person's second sign-in
// adds a device to the same user, and another person gets a user of their own. control.db keeps neither the session
// nor the provider's account id, only their digests.
func TestSignInStartsASessionBoundToANewDevice(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s := buildService(f, log)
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
		listed, err := listDevices(ctx, s, tablet)
		if err != nil || len(listed) != 2 {
			t.Fatalf("ana's devices = %v, %v; want her two", listed, err)
		}
		if listed[0].GetCurrent() || !listed[1].GetCurrent() || !listed[0].GetSignedInAt().AsTime().Before(listed[1].GetSignedInAt().AsTime()) {
			t.Errorf("ana's devices = %v, want the phone, then the tablet calling", listed)
		}
		if d := listed[0].GetDescription(); d.GetPlatform() != apiv1.Platform_PLATFORM_IOS || d.GetModel() != "iPhone18,1" {
			t.Errorf("the phone is described as %v, want as it signed in", d)
		}
		mine, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		theirs, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, other)
		if err != nil {
			t.Fatal(err)
		}
		if a, b := session.ReadCaller(mine), session.ReadCaller(theirs); a.User == b.User || a.Device == listed[1].GetId() {
			t.Errorf("ana's phone runs as %+v and ben as %+v, want two users, and ana's phone as itself", a, b)
		}
		if listed, err := listDevices(ctx, s, other); err != nil || len(listed) != 1 || !listed[0].GetCurrent() {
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
		if form, holds := sink.FindSentinel(rows); holds {
			t.Errorf("control.db holds the provider's account id, %s:\n%s", form, rows)
		}
	})
}

// Each token signs in once: of two sign-ins racing with one token, one starts a session and the other is refused, as
// are a later copy of the token and another token carrying its nonce.
func TestATokenSignsInOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s := buildService(f, log)
		req, err := makeSignInRequest("ana", formatNonce(1))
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
		again, err := makeSignInRequest("ben", formatNonce(1))
		if err != nil {
			t.Fatal(err)
		}
		for name, req := range map[string]apiv1server.SignInRequest{"a copy": req, "another token with its nonce": again} {
			if _, err := s.SignIn(t.Context(), req); connect.CodeOf(err) != connect.CodeUnauthenticated {
				t.Errorf("%s = %v, want Unauthenticated", name, err)
			}
		}
		if n, err := countRows(f, "devices", "1"); err != nil || n != 1 {
			t.Errorf("control.db holds %d devices, %v; want 1", n, err)
		}
	})
}

// A nonce is kept until no token carrying it could pass, then forgotten at a later sign-in.
func TestANonceIsForgottenOnceNoTokenCouldCarryIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := control.Open(t)
		s := buildService(f, sink.New(t))
		if _, err := signIn(t.Context(), s, "ana", 1); err != nil {
			t.Fatal(err)
		}
		time.Sleep(oidc.MaxAge) // the dev token expires MaxAge after it is issued, and its nonce with it
		if _, err := signIn(t.Context(), s, "ana", 2); err != nil {
			t.Fatal(err)
		}
		if n, err := countRows(f, "sign_in_nonces", "1"); err != nil || n != 2 {
			t.Fatalf("control.db holds %d nonces, %v; want both, the first until its last instant", n, err)
		}
		time.Sleep(time.Millisecond)
		if _, err := signIn(t.Context(), s, "ana", 3); err != nil {
			t.Fatal(err)
		}
		if n, err := countRows(f, "sign_in_nonces", "1"); err != nil || n != 2 {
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
		s := buildService(f, sink.New(t))
		ctx := t.Context()
		for trial := range 20 {
			used, err := makeSignInRequest("ana", formatNonce(2*trial))
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.SignIn(ctx, used); err != nil {
				t.Fatal(err)
			}
			time.Sleep(oidc.MaxAge) // the token's last valid instant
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
			later, err := makeSignInRequest("ben", formatNonce(2*trial+1))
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
		"another device's nonce": {func(r *apiv1server.SignInRequest) { r.Nonce = sensitive.NewSecret(formatNonce(9)) },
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
				log := sink.New(t)
				f := control.Open(t)
				google := stub.New(t)
				if tc.code == connect.CodeUnavailable {
					google = stub.New(t, stub.Exchange{
						Request:  stub.Request{Method: http.MethodGet, URL: oidc.GoogleKeys},
						Response: stub.Response{Status: http.StatusBadGateway},
					})
				}
				logger := logging.New(log)
				offered := devIdentity
				offered.Google = []string{"client-1"}
				tokens := oidc.New(offered, time.Time{}, google, logger)
				s := identity.New(f, tokens, (&bucket.Landing{}).Wait, publicURL, push.Gateways{}, logger)
				req, err := makeSignInRequest("ana", formatNonce(1))
				if err != nil {
					t.Fatal(err)
				}
				tc.change(&req)
				_, err = s.SignIn(t.Context(), req)
				if connect.CodeOf(err) != tc.code || !strings.Contains(err.Error(), tc.says) {
					t.Fatalf("SignIn = %v, want %v saying %q", err, tc.code, tc.says)
				}
				if form, holds := sink.FindSentinel(err.Error()); holds {
					t.Errorf("the answer quotes the token, %s: %v", form, err)
				}
				if n, err := countRows(f, "devices", "1"); err != nil || n != 0 {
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
		log := sink.New(t)
		f := control.Open(t)
		s := buildService(f, log)
		ctx := t.Context()
		live, err := signIn(ctx, s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		gone, err := signIn(ctx, s, "ana", 2)
		if err != nil {
			t.Fatal(err)
		}
		out, err := endpoint.Admit(ctx, s.Control(), apiv1connect.AuthServiceSignOutProcedure, gone)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.SignOut(out, apiv1server.SignOutRequest{}); err != nil {
			t.Fatal(err)
		}
		_, err = endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, gone)
		if !errors.Is(err, session.ErrSignIn) {
			t.Errorf("a session that signed out = %v, want %v", err, session.ErrSignIn)
		}
		if form, holds := sink.FindSentinel(err.Error()); holds || strings.Contains(err.Error(), gone) {
			t.Errorf("the refusal quotes the session %s: %v", form, err)
		}
		if _, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, live); err != nil {
			t.Errorf("the other session = %v, want it admitted", err)
		}
	})
}

// Revoking a device signs it out at once, its push registration with it. Revoking it again succeeds, and a device
// that is another user's is out of reach: revoking it changes nothing.
func TestRevokeSignsADeviceOutAtOnce(t *testing.T) {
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
		ben, err := signIn(ctx, s, "ben", 3)
		if err != nil {
			t.Fatal(err)
		}
		lostID, _, err := prove(ctx, t, s, fcm, lost, "fcm-lost", "login-a")
		if err != nil {
			t.Fatal(err)
		}

		benCtx, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceRevokeProcedure, ben)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.Revoke(benCtx, apiv1server.DeviceServiceRevokeRequest{DeviceId: lostID}); err != nil {
			t.Fatalf("revoking another user's device = %v, want it to succeed and change nothing", err)
		}
		if _, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, lost); err != nil {
			t.Fatalf("another user revoked ana's device: %v", err)
		}
		phoneCtx, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceRevokeProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		for range 2 {
			if _, err := s.Revoke(phoneCtx, apiv1server.DeviceServiceRevokeRequest{DeviceId: lostID}); err != nil {
				t.Fatalf("Revoke = %v", err)
			}
		}
		_, err = endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, lost)
		if connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Errorf("the revoked device's next call = %v, want Unauthenticated", err)
		}
		if listed, err := listDevices(ctx, s, phone); err != nil || len(listed) != 1 || !listed[0].GetCurrent() {
			t.Errorf("ana's devices = %v, %v; want the phone alone", listed, err)
		}
		if n, err := countRows(f, "push_registrations", "device_id = ?", lostID); err != nil || n != 0 {
			t.Errorf("the revoked device keeps %d push registrations, %v; want none", n, err)
		}
		if n, err := countRows(f, "push_logins", "device_id = ?", lostID); err != nil || n != 0 {
			t.Errorf("the revoked device keeps %d logins' endpoints, %v; want none", n, err)
		}
	})
}

// Revoke and SignOut end the session at their commit, then answer only once the bucket holds that. A bucket that has
// not caught up answers the wait's refusal while the change stands, and revoking again waits again.
func TestARevocationAnswersOnceTheBucketHoldsIt(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		ctx := t.Context()
		var (
			landing  bucket.Landing
			sessions []string // whose sessions must be refused while the call waits
		)
		s := buildServiceWaitingOn(f, log, landing.Wait, push.Gateways{})
		landing.RunDuring(func() {
			for _, gone := range sessions {
				_, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, gone)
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
		lostCtx, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceListProcedure, lost)
		if err != nil {
			t.Fatal(err)
		}
		phoneCtx, err := endpoint.Admit(ctx, s.Control(), apiv1connect.DeviceServiceRevokeProcedure, phone)
		if err != nil {
			t.Fatal(err)
		}
		sessions = []string{lost}
		landing.Answer(connect.NewError(connect.CodeUnavailable, errors.New("not landed")))
		revoke := apiv1server.DeviceServiceRevokeRequest{DeviceId: session.ReadCaller(lostCtx).Device}
		if _, err := s.Revoke(phoneCtx, revoke); connect.CodeOf(err) != connect.CodeUnavailable || landing.CountCalls() != 1 {
			t.Fatalf("Revoke while the bucket lags = %v after %d waits; want the wait's Unavailable after one", err,
				landing.CountCalls())
		}
		landing.Answer(nil)
		if _, err := s.Revoke(phoneCtx, revoke); err != nil || landing.CountCalls() != 2 {
			t.Fatalf("revoking again = %v after %d waits; want it to wait again, and answer", err, landing.CountCalls())
		}
		out, err := endpoint.Admit(ctx, s.Control(), apiv1connect.AuthServiceSignOutProcedure, laptop)
		if err != nil {
			t.Fatal(err)
		}
		sessions = []string{laptop}
		if _, err := s.SignOut(out, apiv1server.SignOutRequest{}); err != nil || landing.CountCalls() != 3 {
			t.Errorf("SignOut = %v after %d waits; want an answer after its own", err, landing.CountCalls())
		}
	})
}

// ReportSetup logs each step that is failing or stuck by its step and state alone, and nothing for the others.
func TestReportSetupLogsTheStepsHeldUp(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		s := buildService(f, log)
		held, err := signIn(t.Context(), s, "ana", 1)
		if err != nil {
			t.Fatal(err)
		}
		ctx, err := endpoint.Admit(t.Context(), s.Control(), apiv1connect.DeviceServiceReportSetupProcedure, held)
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
		sink.Clean(t, log,
			`"msg":"setup step held up","step":"SETUP_STEP_CHAT_APP_LINKED","state":"SETUP_STATE_FAILING","ms":60000}`,
			`"msg":"setup step held up","step":"SETUP_STEP_HISTORY_RECEIVED","state":"SETUP_STATE_WORKING","ms":60000}`)
		if n := strings.Count(log.String(), "setup step held up"); n != 2 {
			t.Errorf("the log holds %d held-up steps, want 2:\n%s", n, log)
		}
	})
}
