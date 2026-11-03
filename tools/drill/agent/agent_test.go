package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"telephone.computer/server/replica"
)

// wait reads the replica's own /healthz lines: every set copied through a time after the cutoff, and none never.
func TestReplicatedAfterReadsTheReplicasStatus(t *testing.T) {
	t.Parallel()
	cutoff := time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)
	status := func(control, tenants time.Time) string {
		return replica.Status{Passes: map[string]replica.Pass{
			"control.db": {Through: control}, "tenant files": {Through: tenants, Copied: replica.Copied{Files: 5000}},
		}}.String()
	}
	later := cutoff.Add(1500 * time.Millisecond)
	for _, tc := range []struct {
		name    string
		healthz string
		want    bool
	}{
		{"every set copied after the cutoff", status(later, later), true},
		{"the tenant files' pass started before it", status(later, cutoff.Add(-time.Millisecond)), false},
		{"a set never copied", status(later, time.Time{}), false},
		{"no replica lines", "volume X created 2026-11-04T08:00:00Z\n", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := replicatedAfter(tc.healthz, cutoff); got != tc.want {
				t.Fatalf("replicatedAfter(%q) = %v, want %v", tc.healthz, got, tc.want)
			}
		})
	}
}

// The probes answer what arrived: a body's size, and a hold once its time has passed.
func TestProbesAnswerWhatArrived(t *testing.T) {
	t.Parallel()
	reported := make(chan Probed, 2)
	ts := httptest.NewServer(probes(func(p Probed) { reported <- p }))
	t.Cleanup(ts.Close)
	for _, tc := range []struct{ path, body, answer, probe string }{
		{"/body", strings.Repeat("x", 1<<20), "1048576\n", "body"},
		{"/hold?s=0", "window", "held 0s\n", "hold 0s"},
	} {
		res, err := http.Post(ts.URL+tc.path, "application/octet-stream", strings.NewReader(tc.body))
		if err != nil {
			t.Fatal(err)
		}
		answer, err := io.ReadAll(res.Body)
		if err != nil || res.Body.Close() != nil || string(answer) != tc.answer {
			t.Errorf("%s answered %q, %v; want %q", tc.path, answer, err, tc.answer)
		}
		if p := <-reported; p.Probe != tc.probe || p.Bytes != int64(len(tc.body)) || p.Outcome != "answered" {
			t.Errorf("%s reported %+v", tc.path, p)
		}
	}
}
