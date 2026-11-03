package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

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
