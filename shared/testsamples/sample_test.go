package testsamples_test

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"google.golang.org/protobuf/proto"

	apiv1 "telephone.computer/shared/gen/api/v1"
	"telephone.computer/shared/gen/api/v1/apiv1connect"
	"telephone.computer/shared/httpstub"
	"telephone.computer/shared/logtest"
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

const modelURL = "https://model.example.test/v1/memories"

// memories stands in for a server handler under an L4 test: POST /memories?window= with the window's text as its body
// asks the model for the window's memory once, however many devices upload the window at once, and answers 204, or
// 503 when the model failed. It logs each memory made and each failure, by window. Neither its answers nor its log
// hold the text, nor the model's answer, which may quote it.
func memories(model *http.Client, logger *slog.Logger) http.Handler {
	type making struct {
		done chan struct{}
		err  error
	}
	var mu sync.Mutex
	made := map[string]*making{}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		window := r.URL.Query().Get("window")
		mu.Lock()
		m, first := made[window], false
		if m == nil {
			m, first = &making{done: make(chan struct{})}, true
			made[window] = m
		}
		mu.Unlock()
		if first {
			if m.err = ask(r.Context(), model, r.Body); m.err != nil {
				mu.Lock()
				delete(made, window) // the next upload asks again
				mu.Unlock()
			} else {
				logger.Info("a window's memory was made", "window", window)
			}
			close(m.done)
		}
		<-m.done
		if m.err != nil {
			logger.Error("a window's memory was not made", "window", window, "err", m.err)
			http.Error(w, "the memory was not made; send the window again", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

// ask sends a window's text to the model. Its error holds the model's status alone.
func ask(ctx context.Context, model *http.Client, text io.Reader) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, modelURL, text)
	if err != nil {
		return err
	}
	resp, err := model.Do(req)
	if err != nil {
		return err
	}
	if err := resp.Body.Close(); err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("the model answered %d", resp.StatusCode)
	}
	return nil
}

// text is the content a device uploads for window: the sentinel, told apart by its window.
func text(window string) string { return window + ": " + logtest.Sentinel }

// The L4 sample: the handler runs in process, the uploads of each case race in a bubble, which fails at once if one
// never returns, the strict stub is the model and answers each window once, and the content, the sentinel, reaches
// neither an answer nor the log in any form, checked once every upload has returned (C21).
func TestSampleL4RacingUploadsOfOneWindowAskTheModelOnce(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		uploads []string // each upload's window
		model   int      // the model's status
		want    int      // each upload's
		log     string   // a line the handler logs, which proves the log is its sink
	}{
		"one upload": {uploads: []string{"w1"}, model: http.StatusOK, want: http.StatusNoContent,
			log: "a window's memory was made"},
		"two devices racing one window": {uploads: []string{"w1", "w1"}, model: http.StatusOK,
			want: http.StatusNoContent, log: "a window's memory was made"},
		"many devices racing many windows": {uploads: []string{"w1", "w2", "w1", "w3", "w2", "w1"},
			model: http.StatusOK, want: http.StatusNoContent, log: "a window's memory was made"},
		"the model fails, quoting the text": {uploads: []string{"w1"}, model: http.StatusTooManyRequests,
			want: http.StatusServiceUnavailable, log: "a window's memory was not made"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				var exchanges []httpstub.Exchange
				for _, window := range slices.Compact(slices.Sorted(slices.Values(tc.uploads))) {
					exchanges = append(exchanges, httpstub.Exchange{
						Request:  httpstub.Request{Method: http.MethodPost, URL: modelURL, Body: httpstub.Body(text(window))},
						Response: httpstub.Response{Status: tc.model, Body: httpstub.Body(text(window))},
					})
				}
				log := &logtest.Writer{}
				handler := memories(httpstub.New(t, exchanges...), slog.New(slog.NewTextHandler(log, nil)))
				var uploads sync.WaitGroup
				for _, window := range tc.uploads {
					uploads.Go(func() {
						rec := httptest.NewRecorder()
						handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/memories?window="+window,
							strings.NewReader(text(window))))
						if form, holds := logtest.Holds(rec.Body.String()); rec.Code != tc.want || holds {
							t.Errorf("upload of %s: %d %q, holding the content %s; want %d without it", window, rec.Code,
								rec.Body, form, tc.want)
						}
					})
				}
				uploads.Wait()
				logtest.Clean(t, log, tc.log)
			})
		})
	}
}
