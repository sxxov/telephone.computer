package billing

import (
	"context"
	"database/sql"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"telephone.computer/server/api/gen/api/v1/apiv1server"
	"telephone.computer/server/deferred"
	serverv1 "telephone.computer/server/gen/server/v1"
	"telephone.computer/server/store"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logging"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqltx"
)

// secretToken is a Play purchase token a scan of control.db's bytes finds.
const secretToken = "token-" + logtest.Sentinel

// eraseCase is when ana's account is erased, her Play subscription active until an hour after the start: before its
// recheck, or once the recheck has asked Play, answered by Play's status (0 for no recheck), or while it asks.
type eraseCase struct {
	status   int
	inFlight bool
}

var eraseCases = map[string]eraseCase{
	"before the recheck":                {},
	"while the recheck asks Play":       {status: http.StatusOK, inFlight: true},
	"once Play was out of reach for it": {status: http.StatusServiceUnavailable},
}

// erasing is Play's API as the stub answers it, erasing the account first on the recheck's read of the purchase, the
// second read, when inFlight.
type erasing struct {
	next     http.RoundTripper
	inFlight bool
	reads    atomic.Int32
	erase    func(ctx context.Context) error
}

func (e *erasing) RoundTrip(req *http.Request) (*http.Response, error) {
	if e.inFlight && strings.Contains(req.URL.Path, "/purchases/") && e.reads.Add(1) == 2 {
		if err := e.erase(req.Context()); err != nil {
			return nil, err
		}
	}
	return e.next.RoundTrip(req)
}

// erase erases ana's account in b's control.db, whose WAL is wal, as account deletion will: it deletes her users row.
// When claimed, a recheck has claimed her subscription's deferred row, writing it, token and all, to the WAL, so it
// fails t first if the WAL holds none of the token: the positive control for the last scan, which must find none.
func erase(t *testing.T, b *bench, wal string, claimed bool) func(context.Context) error {
	return func(ctx context.Context) error {
		if _, held, err := logtest.FileHolds(wal); claimed && (err != nil || !held) {
			t.Errorf("before the erasure, the WAL holds none of the token the recheck claimed (%v)", err)
		}
		return b.f.Write(ctx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, "DELETE FROM users WHERE id = ?", ana)
			return err
		})
	}
}

// Erasing an account takes its Play purchase token out of control.db: its subscription goes, and its recheck with it,
// in the erasure's transaction, so once control.db is checkpointed neither the file nor its WAL holds the token. A
// recheck asking Play while the account goes writes nothing back, and one waiting to ask again goes too.
func TestErasingAnAccountLeavesNoCopyOfItsPurchaseToken(t *testing.T) {
	t.Parallel()
	for name, tc := range eraseCases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				start := time.Now()
				later := start.Add(time.Hour + deferred.Interval)
				path := filepath.Join(t.TempDir(), "control.db")
				exchanges := []httpstub.Exchange{
					tokenExchange(start, "ya29.a"),
					purchaseRead(secretToken, 200, playBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana, start.Add(time.Hour), nil)),
				}
				if tc.status != 0 {
					body := ""
					if tc.status == http.StatusOK {
						body = playBody("SUBSCRIPTION_STATE_ACTIVE", "team", ana, start.Add(time.Hour+month), nil)
					}
					exchanges = append(exchanges, tokenExchange(later, "ya29.b"), purchaseRead(secretToken, tc.status, body))
				}
				client := &erasing{next: httpstub.New(t, exchanges...).Transport, inFlight: tc.inFlight}
				b, err := newBench(t.Context(), func() *sqltx.File {
					f, err := store.OpenControl(t.Context(), path)
					if err != nil {
						t.Fatal(err)
					}
					t.Cleanup(func() { _ = f.Close() })
					return f
				}, &http.Client{Transport: client})
				if err != nil {
					t.Fatal(err)
				}
				wal, _ := store.SideFiles(path)
				client.erase = erase(t, b, wal, tc.status != 0)
				if _, err := b.s.VerifyPurchase(b.ana, apiv1server.VerifyPurchaseRequest{
					SpaceId: family, Purchase: googlePlay(secretToken),
				}); err != nil {
					t.Fatal(err)
				}
				if err := b.f.Checkpoint(t.Context()); err != nil {
					t.Fatal(err)
				}
				if _, held, err := logtest.FileHolds(path); err != nil || !held {
					t.Fatalf("control.db holds none of the token to begin with (%v)", err)
				}
				if tc.status != 0 {
					time.Sleep(time.Until(later))
					ticker, err := deferred.New(b.f, map[serverv1.DeferredKind]deferred.Handler{
						serverv1.DeferredKind_DEFERRED_KIND_STORE_RECHECK: b.s.Recheck,
						serverv1.DeferredKind_DEFERRED_KIND_DOORBELL:      refuses("a purchase rings no device"),
						serverv1.DeferredKind_DEFERRED_KIND_ERASURE:       refuses("a purchase schedules no erasure"),
					}, logging.New(io.Discard))
					if err != nil {
						t.Fatal(err)
					}
					if err := ticker.Tick(t.Context()); err != nil {
						t.Fatal(err)
					}
				}
				if !tc.inFlight {
					if err := client.erase(t.Context()); err != nil {
						t.Fatal(err)
					}
				}
				if err := b.f.Checkpoint(t.Context()); err != nil {
					t.Fatal(err)
				}
				for _, p := range []string{path, wal} {
					if form, held, err := logtest.FileHolds(p); err != nil || held {
						t.Errorf("after the erasure, %s holds the token (%s), %v", filepath.Base(p), form, err)
					}
				}
				if rechecks, err := b.rechecks(t.Context()); err != nil || len(rechecks) != 0 {
					t.Errorf("rechecks %q, %v; want none", rechecks, err)
				}
			})
		})
	}
}
