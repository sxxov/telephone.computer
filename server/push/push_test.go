package push_test

import (
	"context"
	"database/sql"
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
	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/harness/disk"
	"telephone.computer/server/harness/endpoint"
	"telephone.computer/server/harness/firebase"
	"telephone.computer/server/harness/scheduler"
	"telephone.computer/server/identity/session"
	"telephone.computer/server/push"
	"telephone.computer/server/store"
	controldb "telephone.computer/server/store/control/gen"
	"telephone.computer/shared/database"
	"telephone.computer/shared/digest"
	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/harness/sink"
	"telephone.computer/shared/harness/stub"
	"telephone.computer/shared/harness/templates"
	"telephone.computer/shared/logging"
)

// control is control.db as the server opens it.
var control = templates.New(store.OpenControl)

// secret is the secret of the endpoint registerDevice gives its linked account: the sentinel, so a secret that reaches
// the log fails the test.
const secret = "secret-" + sink.Sentinel

// reference names the linked account registerDevice gives an endpoint.
const reference = "linked-a"

// answerDelivered answers a send FCM takes, and answerRefused refuses one with status.
func answerDelivered() stub.Exchange { return firebase.Send(http.StatusOK, firebase.Delivered) }

func answerRefused(status int) stub.Exchange { return firebase.Send(status, sink.Sentinel) }

// registerDevice signs user's device in to f and registers it, as a proven SetPushRegistration does: its FCM token is
// "fcm-" and user, and reference has the endpoint whose secret is secret. It returns the device's id.
func registerDevice(t *testing.T, f *database.File, user string) string {
	device, err := disk.RegisterDevice(t.Context(), f, user, "fcm-"+user)
	if err == nil {
		err = f.Write(t.Context(), func(tx *sql.Tx) error {
			return controldb.New(tx).SetPushLinkedAccount(t.Context(), controldb.SetPushLinkedAccountParams{
				DeviceID: device, LinkedAccount: reference, Secret: digest.Sum(digest.PushSecret, secret+user),
				SetAt: time.Now().UnixMilli(),
			})
		})
	}
	if err != nil {
		t.Fatal(err)
	}
	return device
}

// ring rings device for the linked account reference names, or for the server's changes when reference is empty, in a
// write of its own, as a request does.
func ring(ctx context.Context, f *database.File, device, reference string) error {
	return f.Write(ctx, func(tx *sql.Tx) error { return push.Ring(ctx, controldb.New(tx), device, reference, time.Now()) })
}

// startRinger returns the server's doorbells over f, sent through a stub of FCM that answers sends in turn, with the
// ticker that runs them as the server does, logging to log; and the stub, which firebase.ReadRings reads.
func startRinger(t *testing.T, f *database.File, log io.Writer, sends ...stub.Exchange) (
	*push.Bells, *deferred.Ticker, *http.Client,
) {
	sender, client := firebase.New(t, sends...)
	bells := push.NewBells(f, push.Gateways{FCM: sender})
	ticker := scheduler.MakeTicker(t, f, map[serverv1.DeferredKind]deferred.Handler{
		serverv1.DeferredKind_DEFERRED_KIND_DOORBELL: bells.Send,
	}, logging.New(log))
	return bells, ticker, client
}

// rang is a doorbell FCM rang, as a test compares it: the token, the collapse key and the linked account it names.
type rang struct{ token, collapse, reference string }

// listRung lists each doorbell FCM was sent through client, sorted.
func listRung(t *testing.T, client *http.Client) []rang {
	var out []rang
	for _, r := range firebase.ReadRings(t, client) {
		if r.Doorbell.GetChallenge() != "" {
			t.Errorf("a doorbell carries a challenge: %v", r.Doorbell)
		}
		out = append(out, rang{r.Token, r.Collapse, r.Doorbell.GetLogin()})
	}
	slices.SortFunc(out, func(a, b rang) int { return strings.Compare(a.collapse, b.collapse) })
	return out
}

// listPending lists each doorbell control.db holds, by key, with when it is due and when it first fell due, in
// milliseconds from start.
func listPending(t *testing.T, f *database.File, start time.Time) map[string][2]int64 {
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

// A burst of changes rings a device once for each linked account, and once for the server's changes, each under its own
// collapse key, so one linked account's pushes never hide another's. The next doorbell for each waits until Pace after
// the last was due: a ring before then is held, and rings at that time.
func TestABurstRingsADeviceOncePerPace(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		device := registerDevice(t, f, "ana")
		_, ticker, fcm := startRinger(t, f, log, answerDelivered(), answerDelivered(), answerDelivered())
		start := time.Now()
		for range 5 {
			for _, l := range []string{reference, ""} {
				if err := ring(t.Context(), f, device, l); err != nil {
					t.Fatal(err)
				}
			}
		}
		tick(t, ticker)
		burst := []rang{{"fcm-ana", "linked:" + reference, reference}, {"fcm-ana", "server", ""}}
		if got := listRung(t, fcm); !slices.Equal(got, burst) {
			t.Fatalf("the burst rang %v, want %v", got, burst)
		}
		if err := ring(t.Context(), f, device, reference); err != nil {
			t.Fatal(err)
		}
		want := map[string][2]int64{device + "/" + reference: {10_000, 10_000}}
		if got := listPending(t, f, start); !maps.Equal(got, want) {
			t.Errorf("after a ring within the pace, control.db holds %v, want %v", got, want)
		}
		time.Sleep(push.Pace - time.Millisecond)
		tick(t, ticker)
		if got := listRung(t, fcm); len(got) != 2 {
			t.Fatalf("a millisecond before the pace ends, FCM rang %v, want nothing more", got)
		}
		time.Sleep(time.Millisecond)
		tick(t, ticker)
		if got := listRung(t, fcm); len(got) != 3 || got[0] != burst[0] {
			t.Fatalf("once the pace ends, FCM rang %v, want the linked account's second doorbell", got)
		}
	})
}

// A doorbell is a row of control.db's, scheduled in the transaction that rings it, so a restart before it is sent
// loses none: the restarted server sends it. Its pace is in control.db too, so the restart rings no doorbell twice.
func TestADoorbellSurvivesARestart(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		path := filepath.Join(t.TempDir(), store.ControlFile)
		before, err := store.OpenControl(t.Context(), path)
		if err != nil {
			t.Fatal(err)
		}
		device := registerDevice(t, before, "ana")
		for range 3 {
			if err := ring(t.Context(), before, device, reference); err != nil {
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
		_, ticker, fcm := startRinger(t, after, log, answerDelivered())
		tick(t, ticker)
		if got, want := listRung(t, fcm), []rang{{"fcm-ana", "linked:" + reference, reference}}; !slices.Equal(got, want) {
			t.Fatalf("after the restart, FCM rang %v, want the one doorbell rung before it", got)
		}
		if err := ring(t.Context(), after, device, reference); err != nil {
			t.Fatal(err)
		}
		tick(t, ticker)
		if got := listRung(t, fcm); len(got) != 1 {
			t.Errorf("a ring at once after the restart rang %v, want it held to the pace", got)
		}
	})
}

// A ring while the doorbell is being sent gets a doorbell of its own, Pace after the one in flight, which keeps when
// the first fell due: a change committed during a send is not folded into it.
func TestARingDuringASendGetsItsOwnDoorbell(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		device := registerDevice(t, f, "ana")
		bells, _, fcm := startRinger(t, f, log, answerDelivered(), answerDelivered())
		ticker := scheduler.MakeTicker(t, f, map[serverv1.DeferredKind]deferred.Handler{
			serverv1.DeferredKind_DEFERRED_KIND_DOORBELL: func(ctx context.Context, key string, payload []byte) error {
				if err := ring(ctx, f, device, reference); err != nil { // the change, committed during the send
					return err
				}
				return bells.Send(ctx, key, payload)
			},
		}, logging.New(log))
		start := time.Now()
		if err := ring(t.Context(), f, device, reference); err != nil {
			t.Fatal(err)
		}
		tick(t, ticker)
		want := map[string][2]int64{device + "/" + reference: {10_000, 0}}
		if got := listPending(t, f, start); !maps.Equal(got, want) {
			t.Fatalf("after a ring during the send, control.db holds %v, want a doorbell Pace later that keeps when "+
				"the first fell due", got)
		}
		time.Sleep(push.Pace)
		tick(t, ticker)
		if got := listRung(t, fcm); len(got) != 2 {
			t.Errorf("FCM rang %v, want the doorbell and the one rung during its send", got)
		}
	})
}

// A doorbell FCM refuses backs off and keeps when it first fell due, through every ring that replaces it, so an FCM
// outage ages the deferred queue into its alert. The refusal is logged by kind alone, quoting nothing of the answer.
func TestAFailingDoorbellAgesThroughItsRings(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		device := registerDevice(t, f, "ana")
		_, ticker, _ := startRinger(t, f, log, answerRefused(http.StatusServiceUnavailable), answerRefused(http.StatusServiceUnavailable))
		start := time.Now()
		for range 2 {
			if err := ring(t.Context(), f, device, ""); err != nil {
				t.Fatal(err)
			}
			tick(t, ticker)
			time.Sleep(push.Pace)
		}
		tick(t, ticker) // reads the queue's age, running nothing: the second refusal backs off
		if age, want := ticker.MeasureAge(time.Now()), time.Since(start); age != want {
			t.Errorf("the queue's age is %v, want %v, since the first doorbell fell due", age, want)
		}
		sink.Clean(t, log, `"msg":"deferred work failed","kind":"DEFERRED_KIND_DOORBELL","attempts":1,`+
			`"err":"fcm: a send answered 503"`)
	})
}

// A token no install takes is dropped, its linked accounts' endpoints with it, and the doorbell is done: nothing rings
// the device again until it registers again.
func TestATokenNoInstallTakesIsDropped(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		device := registerDevice(t, f, "ana")
		_, ticker, _ := startRinger(t, f, log, firebase.Send(http.StatusNotFound, firebase.Unregistered))
		if err := ring(t.Context(), f, device, reference); err != nil {
			t.Fatal(err)
		}
		tick(t, ticker)
		if got := listPending(t, f, time.Now()); len(got) != 0 {
			t.Errorf("control.db holds %v, want the doorbell done", got)
		}
		for _, table := range []string{"push_registrations", "push_linked_accounts"} {
			var n int
			if err := f.Read(t.Context(), func(tx *sql.Tx) error {
				return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM "+table).Scan(&n)
			}); err != nil || n != 0 {
				t.Errorf("%s holds %d rows, %v; want the token's gone", table, n, err)
			}
		}
		if err := ring(t.Context(), f, device, reference); err != nil {
			t.Fatal(err)
		}
		if got := listPending(t, f, time.Now()); len(got) != 0 {
			t.Errorf("ringing the dropped device scheduled %v, want nothing", got)
		}
	})
}

// RingUser rings each of the user's registered devices for the server's changes, and no one else's.
func TestRingUserRingsEachOfTheUsersRegisteredDevices(t *testing.T) {
	t.Parallel()
	f := control.Open(t)
	ana, ben := registerDevice(t, f, "ana"), registerDevice(t, f, "ben")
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
	got := listPending(t, f, time.Now())
	if _, ok := got[ana+"/"]; !ok || len(got) != 1 {
		t.Errorf("control.db holds %v, want ana's registered device's doorbell alone, not ben's %s", got, ben)
	}
}

// A chat app's web push to a linked account's endpoint rings that linked account's doorbell, and answers 201, keeping
// nothing of the push and logging the route by its pattern alone, never the secret in its path. A secret no endpoint
// holds answers 410, so the chat app stops pushing to it.
func TestTheRelayRingsTheLinkedAccountItsEndpointNames(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		log := sink.New(t)
		f := control.Open(t)
		device := registerDevice(t, f, "ana")
		bells := push.NewBells(f, push.Gateways{})
		logger := logging.New(log)
		mux := api.NewMux(logger, session.Gate(f))
		mux.RouteWithBody(push.Route, push.RelayBytesMax, bells.MakeRelay())
		ts := endpoint.ServeInMemory(t, mux, logger)
		post := func(secret string) int {
			res, err := ts.Client().Post(ts.URL+push.Path+secret, "application/octet-stream",
				strings.NewReader(sink.Sentinel))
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
		if got := listPending(t, f, time.Now()); len(got) != 1 || got[device+"/"+reference] != [2]int64{0, 0} {
			t.Fatalf("control.db holds %v, want the linked account's doorbell", got)
		}
		if code := post(secret + "eve"); code != http.StatusGone {
			t.Errorf("a push to no endpoint answered %d, want 410", code)
		}
		sink.Clean(t, log, `"msg":"route","route":"POST /push/{secret}","status":201`,
			`"msg":"route","route":"POST /push/{secret}","status":410`)
	})
}
