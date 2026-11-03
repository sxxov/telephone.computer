package harness_test

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
	"telephone.computer/shared/sqlitetest"
)

// stateCache stands in for core code under an L1 test: it answers the server's state version, and asks the server
// again once its answer is older than maxAge.
type stateCache struct {
	client  apiv1connect.StateServiceClient
	maxAge  time.Duration
	version uint64
	at      time.Time
}

func (c *stateCache) Version(ctx context.Context) (uint64, error) {
	if !c.at.IsZero() && time.Since(c.at) < c.maxAge {
		return c.version, nil
	}
	resp, err := c.client.GetState(ctx, &apiv1.GetStateRequest{})
	if err != nil {
		return 0, err
	}
	c.version, c.at = resp.GetStateVersion(), time.Now()
	return c.version, nil
}

const server = "https://api.telephone.test"

// state is the server answering GetState with version: the generated types' bytes, never hand-written ones.
func state(t *testing.T, version uint64) httpstub.Exchange {
	body, err := proto.Marshal(&apiv1.GetStateResponse{StateVersion: version})
	if err != nil {
		t.Fatal(err)
	}
	return httpstub.Exchange{
		Request: httpstub.Request{Method: http.MethodPost, URL: server + apiv1connect.StateServiceGetStateProcedure},
		Response: httpstub.Response{Status: http.StatusOK, Header: http.Header{"Content-Type": {"application/proto"}},
			Body: body},
	}
}

// The L1 sample: the strict stub answers only the calls each case expects, and the bubble's clock moves only when
// the test sleeps, at once.
func TestSampleL1AStaleStateIsAskedForAgain(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		later    time.Duration
		answered []uint64
		want     uint64
	}{
		"a fresh answer is reused":          {later: 59 * time.Second, answered: []uint64{1}, want: 1},
		"a stale answer is asked for again": {later: time.Minute, answered: []uint64{1, 2}, want: 2},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var exchanges []httpstub.Exchange
				for _, v := range tc.answered {
					exchanges = append(exchanges, state(t, v))
				}
				cache := &stateCache{
					client: apiv1connect.NewStateServiceClient(httpstub.New(t, exchanges...), server), maxAge: time.Minute,
				}
				if _, err := cache.Version(t.Context()); err != nil {
					t.Fatal(err)
				}
				time.Sleep(tc.later)
				if got, err := cache.Version(t.Context()); err != nil || got != tc.want {
					t.Errorf("Version after %v = %d, %v; want %d", tc.later, got, err, tc.want)
				}
			})
		})
	}
}

// memories stands in for a server handler under an L4 test: POST /memories?key=&text= stores a memory once per key,
// stamped with the time, and refuses one without a key. Neither its answers nor its log hold the text.
func memories(db *sql.DB, logger *slog.Logger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("key") == "" {
			logger.Warn("refused an upload without a key")
			http.Error(w, "an upload needs a key", http.StatusBadRequest)
			return
		}
		_, err := db.ExecContext(r.Context(), `INSERT INTO memory VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING`,
			r.FormValue("key"), r.FormValue("text"), time.Now().Unix())
		if err != nil {
			logger.Error("store a memory", "err", err)
			http.Error(w, "the memory was not stored", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

// schema stands in for a store's migrations, such as a tenant file's.
var schema = fstest.MapFS{"0001_baseline.sql": {Data: []byte(
	"CREATE TABLE memory (key TEXT PRIMARY KEY, text TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;")}}

// The L4 sample: the handler runs in process on a template copy of the schema, the uploads of each case race, and
// their content, the sentinel, reaches neither an answer nor the log (C21).
func TestSampleL4RacingUploadsOfOneWindowStoreOneMemory(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		keys    []string // "" is an upload without a key
		stored  int
		refused int
	}{
		"one upload":                       {keys: []string{"w1"}, stored: 1},
		"two devices racing one window":    {keys: []string{"w1", "w1"}, stored: 1},
		"two windows at once":              {keys: []string{"w1", "w2"}, stored: 2},
		"an upload without a key":          {keys: []string{""}, refused: 1},
		"many devices racing many windows": {keys: []string{"w1", "w2", "", "w1", "w3", "w2", "w1"}, stored: 3, refused: 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				db, log := sqlitetest.Open(t, sqlitetest.Mattn, schema), &logtest.Writer{}
				handler := memories(db, slog.New(slog.NewTextHandler(log, nil)))
				time.Sleep(time.Hour)
				var uploads sync.WaitGroup
				refused := make(chan int, len(tc.keys))
				for _, key := range tc.keys {
					uploads.Go(func() {
						rec := httptest.NewRecorder()
						handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost,
							"/memories?key="+key+"&text="+logtest.Sentinel, nil))
						if rec.Code == http.StatusBadRequest {
							refused <- 1
						}
						if rec.Code != http.StatusNoContent && rec.Code != http.StatusBadRequest ||
							strings.Contains(rec.Body.String(), logtest.Sentinel) {
							t.Errorf("upload of %q: %d %s", key, rec.Code, rec.Body)
						}
					})
				}
				uploads.Wait()
				var stored int
				var at int64
				err := db.QueryRow(`SELECT count(*), coalesce(max(created_at), ?) FROM memory`, time.Now().Unix()).Scan(&stored, &at)
				if err != nil || stored != tc.stored || len(refused) != tc.refused || !time.Unix(at, 0).Equal(time.Now()) {
					t.Errorf("stored %d at %v, refused %d (%v); want %d at %v, %d refused", stored, time.Unix(at, 0).UTC(),
						len(refused), err, tc.stored, time.Now(), tc.refused)
				}
				if strings.Contains(log.String(), logtest.Sentinel) {
					t.Errorf("the log holds the content:\n%s", log)
				}
			})
		})
	}
}
