package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// ProbeResult is one probe request as the machine saw it, a JSON line on the probe's output: what it was, how many body
// bytes arrived, and whether it was answered or dropped, after how long.
type ProbeResult struct {
	Probe   string
	Bytes   int64
	Outcome string
	Took    time.Duration
}

// probe serves Fly's proxy probes (probes) on addr until ctx ends, writing a line to out for each.
func probe(ctx context.Context, addr string, out io.Writer) error {
	var mu sync.Mutex
	srv := &http.Server{Addr: addr, ReadHeaderTimeout: 10 * time.Second, Handler: serveProbes(func(p ProbeResult) {
		mu.Lock()
		defer mu.Unlock()
		_ = json.NewEncoder(out).Encode(p) // a line that cannot be written has no reader left: the session is gone
	})}
	stopped := context.AfterFunc(ctx, func() { _ = srv.Close() })
	defer stopped()
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// serveProbes answers the proxy probes, and tells report of each:
//   - POST /hold?s=N reads the body, then sends nothing for N seconds before it answers, as a call waiting on the model
//     does;
//   - POST /body reads the whole body and answers how many bytes arrived.
func serveProbes(report func(ProbeResult)) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /hold", func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		n, err := io.Copy(io.Discard, r.Body)
		seconds, parseErr := strconv.Atoi(r.URL.Query().Get("s"))
		if err := errors.Join(err, parseErr); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		p := ProbeResult{Probe: fmt.Sprintf("hold %ds", seconds), Bytes: n}
		select {
		case <-time.After(time.Duration(seconds) * time.Second):
			_, err := fmt.Fprintf(w, "held %ds\n", seconds)
			p.Outcome = describeOutcome("answered", err)
		case <-r.Context().Done():
			p.Outcome = "dropped"
		}
		p.Took = time.Since(start)
		report(p)
	})
	mux.HandleFunc("POST /body", func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		n, err := io.Copy(io.Discard, r.Body)
		if err == nil {
			_, err = fmt.Fprintf(w, "%d\n", n)
		}
		report(ProbeResult{Probe: "body", Bytes: n, Outcome: describeOutcome("answered", err), Took: time.Since(start)})
	})
	return mux
}

func describeOutcome(ok string, err error) string {
	if err != nil {
		return "failed: " + err.Error()
	}
	return ok
}
