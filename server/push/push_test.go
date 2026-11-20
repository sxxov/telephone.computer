package push_test

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/api"
	"telephone.computer/server/api/apitest"
	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/server/push/fcm/fcmtest"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/server/store/storetest"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqlitetest"
	"telephone.computer/shared/sqltx"
)

// control is control.db as the server opens it.
var control = sqlitetest.New(store.OpenControl)

// secret is the secret of the endpoint registered gives its login: the sentinel, so a secret that reaches the log
// fails the test.
const secret = "secret-" + logtest.Sentinel

// login is the login registered gives an endpoint.
const login = "login-a"

// delivered is a send FCM takes, and refused one it answers with status.
func delivered() httpstub.Exchange { return fcmtest.Send(http.StatusOK, fcmtest.Delivered) }

func refused(status int) httpstub.Exchange { return fcmtest.Send(status, logtest.Sentinel) }

// registered signs user's device in to f and registers it, as a proven SetPushRegistration does: its FCM token is
// "fcm-" and user, and login has the endpoint whose secret is secret. It returns the device's id.
func registered(t *testing.T, f *sqltx.File, user string) string {
	device, err := storetest.Registered(t.Context(), f, user, "fcm-"+user)
	if err == nil {
		err = f.Write(t.Context(), func(tx *sql.Tx) error {
			return controldb.New(tx).SetPushLogin(t.Context(), controldb.SetPushLoginParams{
				DeviceID: device, Login: login, Secret: digest.Sum(digest.PushSecret, secret+user),
				SetAt: time.Now().UnixMilli(),
			})
		})
	}
	if err != nil {
		t.Fatal(err)
	}
	return device
}

// ring rings device for login, or for the server's changes when login is empty, in a write of its own, as a request
// does.
func ring(ctx context.Context, f *sqltx.File, device, login string) error {
	return f.Write(ctx, func(tx *sql.Tx) error { return push.Ring(ctx, controldb.New(tx), device, login, time.Now()) })
}

// ringer is the server's doorbells over f, sent through a stub of FCM that answers sends in turn, with the ticker that
// runs them as the server does, logging to log; and the stub, which fcmtest.Rung reads.
func ringer(t *testing.T, f *sqltx.File, log io.Writer, sends ...httpstub.Exchange) (
	*push.Bells, *deferred.Ticker, *http.Client,
) {
	sender, client := fcmtest.New(t, sends...)
	bells := push.NewBells(f, push.Gateways{FCM: sender})
	ticker, err := deferred.New(f, map[serverv1.DeferredKind]deferred.Handler{
		serverv1.DeferredKind_DEFERRED_KIND_DOORBELL: bells.Send,
		serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK: func(context.Context, string, []byte) error {
			return errors.New("a doorbell schedules no store recheck")
		},
		serverv1.DeferredKind_DEFERRED_KIND_ERASURE: func(context.Context, string, []byte) error {
			return errors.New("a doorbell schedules no erasure")
		},
	}, logging.New(log))
	if err != nil {
		t.Fatal(err)
	}
	return bells, ticker, client
}

// rang is a doorbell FCM rang, as a test compares it: the token, the collapse key and the login it names.
type rang struct{ token, collapse, login string }

// rung is each doorbell FCM was sent through client, sorted.
func rung(t *testing.T, client *http.Client) []rang {
	var out []rang
	for _, r := range fcmtest.Rung(t, client) {
		if r.Doorbell.GetChallenge() != "" {
			t.Errorf("a doorbell carries a challenge: %v", r.Doorbell)
		}
		out = append(out, rang{r.Token, r.Collapse, r.Doorbell.GetLogin()})
	}
	slices.SortFunc(out, func(a, b rang) int { return strings.Compare(a.collapse, b.collapse) })
	return out
}

// pending is each doorbell control.db holds, by key, with when it is due and when it first fell due, in milliseconds
// from start.
func pending(t *testing.T, f *sqltx.File, start time.Time) map[string][2]int64 {
	out := map[string][2]int64{}
	err := f.Read(t.Context(), func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(t.Context(), "SELECT key, due_at, first_due_at FROM deferred")
		if err != nil {
			return err
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var key string
			var due, first int64
			if err := rows.Scan(&key, &due, &first); err != nil {
				return err
			}
			out[key] = [2]int64{due - start.UnixMilli(), first - start.UnixMilli()}
		}
		return rows.Err()
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// tick runs the ticker once, as its Run does at a commit or a due time.
func tick(t *testing.T, ticker *deferred.Ticker) {
	if err := ticker.Tick(t.Context()); err != nil {
		t.Fatal(err)
	}
}

// A burst of changes rings a device once for each login, and once for the server's changes, each under its own
// collapse key, so one login's pushes never hide another's. The next doorbell for each waits until Pace after the last
// was due: a ring before then is held, and rings at that time.
func TestABurstRingsADeviceOncePerPace(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		device := registered(t, f, "ana")
		_, ticker, fcm := ringer(t, f, log, delivered(), delivered(), delivered())
		start := time.Now()
		for range 5 {
			for _, l := range []string{login, ""} {
				if err := ring(t.Context(), f, device, l); err != nil {
					t.Fatal(err)
				}
			}
		}
		tick(t, ticker)
		burst := []rang{{"fcm-ana", "login:" + login, login}, {"fcm-ana", "server", ""}}
		if got := rung(t, fcm); !slices.Equal(got, burst) {
			t.Fatalf("the burst rang %v, want %v", got, burst)
		}
		if err := ring(t.Context(), f, device, login); err != nil {
			t.Fatal(err)
		}
		want := map[string][2]int64{device + "/" + login: {10_000, 10_000}}
		if got := pending(t, f, start); !maps.Equal(got, want) {
			t.Errorf("after a ring within the pace, control.db holds %v, want %v", got, want)
		}
		time.Sleep(push.Pace - time.Millisecond)
		tick(t, ticker)
		if got := rung(t, fcm); len(got) != 2 {
			t.Fatalf("a millisecond before the pace ends, FCM rang %v, want nothing more", got)
		}
		time.Sleep(time.Millisecond)
		tick(t, ticker)
		if got := rung(t, fcm); len(got) != 3 || got[0] != burst[0] {
			t.Fatalf("once the pace ends, FCM rang %v, want the login's second doorbell", got)
		}
	})
}

// A doorbell is a row of control.db's, scheduled in the transaction that rings it, so a restart before it is sent
// loses none: the restarted server sends it. Its pace is in control.db too, so the restart rings no doorbell twice.
func TestADoorbellSurvivesARestart(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		path := filepath.Join(t.TempDir(), store.ControlName)
		before, err := store.OpenControl(t.Context(), path)
		if err != nil {
			t.Fatal(err)
		}
		device := registered(t, before, "ana")
		for range 3 {
			if err := ring(t.Context(), before, device, login); err != nil {
				t.Fatal(err)
			}
		}
		if err := before.Close(); err != nil { // the server stops before its ticker reads
			t.Fatal(err)
		}
		after, err := store.OpenControl(t.Context(), path)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := after.Close(); err != nil {
				t.Error(err)
			}
		})
		_, ticker, fcm := ringer(t, after, log, delivered())
		tick(t, ticker)
		if got, want := rung(t, fcm), []rang{{"fcm-ana", "login:" + login, login}}; !slices.Equal(got, want) {
			t.Fatalf("after the restart, FCM rang %v, want the one doorbell rung before it", got)
		}
		if err := ring(t.Context(), after, device, login); err != nil {
			t.Fatal(err)
		}
		tick(t, ticker)
		if got := rung(t, fcm); len(got) != 1 {
			t.Errorf("a ring at once after the restart rang %v, want it held to the pace", got)
		}
	})
}

// A ring while the doorbell is being sent gets a doorbell of its own, Pace after the one in flight, which keeps when the
// first fell due: a change committed during a send is not folded into it.
func TestARingDuringASendGetsItsOwnDoorbell(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		device := registered(t, f, "ana")
		bells, _, fcm := ringer(t, f, log, delivered(), delivered())
		ticker, err := deferred.New(f, map[serverv1.DeferredKind]deferred.Handler{
			serverv1.DeferredKind_DEFERRED_KIND_DOORBELL: func(ctx context.Context, key string, payload []byte) error {
				if err := ring(ctx, f, device, login); err != nil { // the change, committed during the send
					return err
				}
				return bells.Send(ctx, key, payload)
			},
			serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK: func(context.Context, string, []byte) error {
				return errors.New("a doorbell schedules no store recheck")
			},
			serverv1.DeferredKind_DEFERRED_KIND_ERASURE: func(context.Context, string, []byte) error {
				return errors.New("a doorbell schedules no erasure")
			},
		}, logging.New(log))
		if err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		if err := ring(t.Context(), f, device, login); err != nil {
			t.Fatal(err)
		}
		tick(t, ticker)
		want := map[string][2]int64{device + "/" + login: {10_000, 0}}
		if got := pending(t, f, start); !maps.Equal(got, want) {
			t.Fatalf("after a ring during the send, control.db holds %v, want a doorbell Pace later that keeps when "+
				"the first fell due", got)
		}
		time.Sleep(push.Pace)
		tick(t, ticker)
		if got := rung(t, fcm); len(got) != 2 {
			t.Errorf("FCM rang %v, want the doorbell and the one rung during its send", got)
		}
	})
}

// A doorbell FCM refuses backs off and keeps when it first fell due, through every ring that replaces it, so an FCM
// outage ages the deferred queue into its alert. The refusal is logged by kind alone, quoting nothing of the answer.
func TestAFailingDoorbellAgesThroughItsRings(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		device := registered(t, f, "ana")
		_, ticker, _ := ringer(t, f, log, refused(http.StatusServiceUnavailable), refused(http.StatusServiceUnavailable))
		start := time.Now()
		for range 2 {
			if err := ring(t.Context(), f, device, ""); err != nil {
				t.Fatal(err)
			}
			tick(t, ticker)
			time.Sleep(push.Pace)
		}
		tick(t, ticker) // reads the queue's age, running nothing: the second refusal backs off
		if age, want := ticker.Age(time.Now()), time.Since(start); age != want {
			t.Errorf("the queue's age is %v, want %v, since the first doorbell fell due", age, want)
		}
		logtest.Clean(t, log, `"msg":"deferred work failed","kind":"DEFERRED_KIND_DOORBELL","attempts":1,`+
			`"err":"fcm: a send answered 503"`)
	})
}

// A token no install takes is dropped, its logins' endpoints with it, and the doorbell is done: nothing rings the
// device again until it registers again.
func TestATokenNoInstallTakesIsDropped(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		device := registered(t, f, "ana")
		_, ticker, _ := ringer(t, f, log, fcmtest.Send(http.StatusNotFound, fcmtest.Unregistered))
		if err := ring(t.Context(), f, device, login); err != nil {
			t.Fatal(err)
		}
		tick(t, ticker)
		if got := pending(t, f, time.Now()); len(got) != 0 {
			t.Errorf("control.db holds %v, want the doorbell done", got)
		}
		for _, table := range []string{"push_registrations", "push_logins"} {
			var n int
			if err := f.Read(t.Context(), func(tx *sql.Tx) error {
				return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM "+table).Scan(&n)
			}); err != nil || n != 0 {
				t.Errorf("%s holds %d rows, %v; want the token's gone", table, n, err)
			}
		}
		if err := ring(t.Context(), f, device, login); err != nil {
			t.Fatal(err)
		}
		if got := pending(t, f, time.Now()); len(got) != 0 {
			t.Errorf("ringing the dropped device scheduled %v, want nothing", got)
		}
	})
}

// RingUser rings each of the user's registered devices for the server's changes, and no one else's.
func TestRingUserRingsEachOfTheUsersRegisteredDevices(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	ana, ben := registered(t, f, "ana"), registered(t, f, "ben")
	if err := f.Write(t.Context(), func(tx *sql.Tx) error {
		q := controldb.New(tx)
		if err := q.AddDevice(t.Context(), controldb.AddDeviceParams{
			ID: "unregistered", UserID: "ana", Session: "s", Platform: apiv1.Platform_PLATFORM_IOS, Model: "iPhone18,1",
		}); err != nil {
			return err
		}
		return push.RingUser(t.Context(), q, "ana", time.Now())
	}); err != nil {
		t.Fatal(err)
	}
	got := pending(t, f, time.Now())
	if _, ok := got[ana+"/"]; !ok || len(got) != 1 {
		t.Errorf("control.db holds %v, want ana's registered device's doorbell alone, not ben's %s", got, ben)
	}
}

// A chat app's web push to a login's endpoint rings that login's doorbell, and answers 201, keeping nothing of the
// push and logging the route by its pattern alone, never the secret in its path. A secret no endpoint holds answers
// 410, so the chat app stops pushing to it.
func TestTheRelayRingsTheLoginItsEndpointNames(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := logtest.New(t)
		f := control.Open(t)
		device := registered(t, f, "ana")
		bells := push.NewBells(f, push.Gateways{})
		logger := logging.New(log)
		mux := api.NewMux(logger, session.Gate(f))
		mux.Route(push.Route, push.RelayBytesMax, bells.Relay())
		ts := apitest.ServeInMemory(t, mux, logger)
		post := func(secret string) int {
			res, err := ts.Client().Post(ts.URL+push.Path+secret, "application/octet-stream",
				strings.NewReader(logtest.Sentinel))
			if err != nil {
				t.Fatal(err)
			}
			if err := res.Body.Close(); err != nil {
				t.Fatal(err)
			}
			return res.StatusCode
		}
		if code := post(secret + "ana"); code != http.StatusCreated {
			t.Fatalf("a push to the endpoint answered %d, want 201", code)
		}
		if got := pending(t, f, time.Now()); len(got) != 1 || got[device+"/"+login] != [2]int64{0, 0} {
			t.Fatalf("control.db holds %v, want the login's doorbell", got)
		}
		if code := post(secret + "eve"); code != http.StatusGone {
			t.Errorf("a push to no endpoint answered %d, want 410", code)
		}
		logtest.Clean(t, log, `"msg":"route","route":"POST /push/{secret}","status":201`,
			`"msg":"route","route":"POST /push/{secret}","status":410`)
	})
}
