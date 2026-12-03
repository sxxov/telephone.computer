package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"telephone.computer/server/config"
)

// The agent acts only on a server whose replica is a drill's own prefix in a bucket: never the serving machine's copy,
// nor a directory.
func TestTheAgentActsOnADrillsPrefixAlone(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		replica string
		allowed bool
	}{
		{"s3://telephone-computer-staging-v3-backups/drill-20261104-090000", true},
		{"s3://telephone-computer-staging-v3-backups/data", false},
		{"s3://telephone-computer-staging-v3-backups/data/drill-20261104-090000", false},
		{"file:///srv/drill-20261104-090000", false},
	} {
		r, err := config.ParseReplica(tc.replica)
		if err != nil {
			t.Fatal(err)
		}
		if err := checkDrillsOnly(r); (err == nil) != tc.allowed {
			t.Errorf("checkDrillsOnly(%s) = %v, want allowed %v", tc.replica, err, tc.allowed)
		}
	}
}

// The probes answer what arrived: a body's size, and a hold once its time has passed.
func TestProbesAnswerWhatArrived(t *testing.T) {
	t.Parallel()
	reported := make(chan ProbeResult, 2)
	ts := httptest.NewServer(serveProbes(func(p ProbeResult) { reported <- p }))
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
