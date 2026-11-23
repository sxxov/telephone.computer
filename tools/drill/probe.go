package main

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"telephone.computer/server/api"
	"telephone.computer/shared/window"
)

// ProbeHolds are how long a probe keeps a request silent, in seconds: beyond a call's 60 s client deadline (RFC §7.3),
// up to five minutes.
var ProbeHolds = []int{30, 60, 75, 90, 120, 180, 300}

// ProbeBodies are the request bodies a probe sends, in bytes: a window's media, the largest request the server reads (a
// window's media as JSON carries it, with its framing), and two and four times that.
var ProbeBodies = []int64{
	window.MediaBytesMax, int64(api.RequestBytesMax), 2 * int64(api.RequestBytesMax), 4 * int64(api.RequestBytesMax),
}

// probeResult is one probe as this Mac saw it: the status the proxy answered, or the error, and how long it took.
type probeResult struct {
	Probe  string
	Status int
	Answer string
	Err    string
	Took   time.Duration
}

func (p probeResult) String() string {
	if p.Err != "" {
		return fmt.Sprintf("%-10s failed after %s: %s", p.Probe, p.Took.Round(time.Second), p.Err)
	}
	return fmt.Sprintf("%-10s %d %q after %s", p.Probe, p.Status, p.Answer, p.Took.Round(time.Second))
}

// buildProbeClient dials over IPv6 alone, since only the app's dedicated IPv6 address carries a port other than 80 and
// 443, and speaks HTTP/2, as the core's Connect client does.
func buildProbeClient() *http.Client {
	dialer := &net.Dialer{Timeout: 30 * time.Second}
	return &http.Client{Transport: &http.Transport{
		ForceAttemptHTTP2: true,
		DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
			return dialer.DialContext(ctx, "tcp6", addr)
		},
	}}
}

// probeProxy sends every probe to the agent's probe server through Fly's proxy at https://host:port. The holds run
// at once; the bodies one after another beside them. Each probe has a connection of its own, so a probe the proxy
// cuts takes no other with it.
func probeProxy(ctx context.Context, host string, port int) []probeResult {
	base := fmt.Sprintf("https://%s:%d", host, port)
	results := make([]probeResult, len(ProbeHolds)+len(ProbeBodies))
	var wg sync.WaitGroup
	for i, s := range ProbeHolds {
		wg.Go(func() {
			results[i] = sendProbe(ctx, buildProbeClient(), fmt.Sprintf("hold %ds", s), fmt.Sprintf("%s/hold?s=%d", base, s), 0)
		})
	}
	wg.Go(func() {
		for i, size := range ProbeBodies {
			results[len(ProbeHolds)+i] = sendProbe(ctx, buildProbeClient(), fmt.Sprintf("body %dB", size), base+"/body", size)
		}
	})
	wg.Wait()
	return results
}

// sendProbe posts size zero bytes to url and records the answer.
func sendProbe(ctx context.Context, client *http.Client, probe, url string, size int64) probeResult {
	start := time.Now()
	r := probeResult{Probe: probe}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, io.LimitReader(zeros{}, size))
	if err == nil {
		req.ContentLength = size
		var res *http.Response
		if res, err = client.Do(req); err == nil {
			answer, readErr := io.ReadAll(io.LimitReader(res.Body, 200))
			r.Status, r.Answer, err = res.StatusCode, strings.TrimSpace(string(answer)), readErr
			_ = res.Body.Close()
		}
	}
	if err != nil {
		r.Err = err.Error()
	}
	r.Took = time.Since(start)
	return r
}

// zeros reads as an endless run of zero bytes.
type zeros struct{}

func (zeros) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}
