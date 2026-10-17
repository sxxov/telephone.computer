package sync

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"
)

// summaryFake is the fake API's setup summary side (`PUT /v2/devices/self/setup`).
// It keeps the real API's bound: a write of a network less than the interval
// after the last stored write of that network is answered too_soon with the
// wait left. Each network of a device has its own clock.
type summaryFake struct {
	// interval is the bound; zero is the limits' summaryInterval.
	interval time.Duration
	// stored holds each stored body; attempts counts every request.
	stored    []map[string]any
	attempts  int
	lastWrite map[string]time.Time
	// script answers the next requests first: "garbage" answers 500 with no
	// kind (an answer this version cannot read), "too_soon:<ms>" refuses with
	// that wait, "invalid" answers 400, and "unauthenticated" answers 401.
	script []string
}

// putSummary answers `PUT /v2/devices/self/setup`; serve holds the lock.
func (f *fakeAPI) putSummary(w http.ResponseWriter, body map[string]any) {
	d := &f.summary
	d.attempts++
	if len(d.script) > 0 {
		step := d.script[0]
		d.script = d.script[1:]
		switch {
		case step == "garbage":
			w.WriteHeader(500)
			return
		case step == "invalid":
			f.answer(w, 400, map[string]any{"kind": "invalid_request"})
			return
		case step == "unauthenticated":
			f.answer(w, 401, map[string]any{"kind": "unauthenticated"})
			return
		case len(step) > 9 && step[:9] == "too_soon:":
			ms, _ := strconv.Atoi(step[9:])
			f.answer(w, 429, map[string]any{"kind": "too_soon", "retryAfterMs": ms})
			return
		}
	}
	if f.unregisteredDevice {
		f.answer(w, 409, map[string]any{"kind": "device_registration_required"})
		return
	}
	now := f.clock.Now()
	interval := d.interval
	if interval == 0 {
		interval = summaryInterval
	}
	network, _ := body["network"].(string)
	if last, written := d.lastWrite[network]; written && now.Sub(last) < interval {
		wait := last.Add(interval).Sub(now)
		f.answer(w, 429, map[string]any{"kind": "too_soon", "retryAfterMs": wait.Milliseconds()})
		return
	}
	if d.lastWrite == nil {
		d.lastWrite = map[string]time.Time{}
	}
	d.lastWrite[network] = now
	d.stored = append(d.stored, body)
	f.answer(w, 200, map[string]any{"kind": "stored"})
}

// summaryRequests is how many setup summary requests the API received.
func (f *fakeAPI) summaryRequests() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.summary.attempts
}

// summaries are the bodies the API stored, oldest first.
func (f *fakeAPI) summaries() []map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]map[string]any(nil), f.summary.stored...)
}

// summaryFacts reads a stored body's facts by fact id.
func summaryFacts(body map[string]any) map[string]map[string]any {
	found := map[string]map[string]any{}
	raw, _ := json.Marshal(body["facts"])
	var facts []map[string]any
	_ = json.Unmarshal(raw, &facts)
	for _, fact := range facts {
		found[fact["fact"].(string)] = fact
	}
	return found
}
