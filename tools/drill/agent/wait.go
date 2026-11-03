package main

import (
	"cmp"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// Waited is wait's answer: the server's last /healthz, how long the wait took, and the server's memory then.
type Waited struct {
	Healthz string
	Took    time.Duration
	Memory  Memory
}

// wait polls the server's /healthz every second until it answers, if serving, or else until it says every set's
// last complete pass started after after.
func wait(ctx context.Context, s server, after string, serving bool) (Waited, error) {
	start := time.Now()
	var cutoff time.Time
	if !serving {
		var err error
		if cutoff, err = time.Parse(time.RFC3339Nano, after); err != nil {
			return Waited{}, errors.New("wait needs -serving or -after with an RFC 3339 time")
		}
	}
	host, port, err := net.SplitHostPort(s.config.Addr)
	if err != nil {
		return Waited{}, err
	}
	url := "http://" + net.JoinHostPort(cmp.Or(host, "localhost"), port) + "/healthz"
	client := &http.Client{Timeout: 10 * time.Second}
	var body string
	err = poll(ctx, time.Second, func() (bool, error) {
		res, err := client.Get(url)
		if err != nil {
			return false, nil // not serving yet: restoring or migrating
		}
		b, err := io.ReadAll(res.Body)
		if err := errors.Join(err, res.Body.Close()); err != nil || res.StatusCode != http.StatusOK {
			return false, err
		}
		body = string(b)
		return serving || replicatedAfter(body, cutoff), nil
	})
	if err != nil {
		return Waited{}, err
	}
	m, err := s.memory()
	return Waited{Healthz: body, Took: time.Since(start), Memory: m}, err
}

// replicatedLine is a /healthz line saying how far a set of files is copied (replica.Status.String).
var replicatedLine = regexp.MustCompile(`(?m)^replicated (.+) through (\S+), last copying`)

// replicatedAfter reports whether healthz shows at least one set and says of every set that its last complete pass
// started after cutoff, so every change made before cutoff is in the bucket.
func replicatedAfter(healthz string, cutoff time.Time) bool {
	lines := replicatedLine.FindAllStringSubmatch(healthz, -1)
	for _, line := range lines {
		through, err := time.Parse(time.RFC3339Nano, line[2])
		if err != nil || !through.After(cutoff) {
			return false
		}
	}
	return len(lines) > 0 && !strings.Contains(healthz, "through never")
}
