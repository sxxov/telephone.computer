package main

import (
	"maps"
	"strings"
	"testing"
)

// A threshold is v1's: max(baseline - tolerance, floor) when higher is better, min(baseline + tolerance, ceiling)
// when lower is, the floor or the ceiling alone without a baseline, to six decimals.
func TestThresholdsAreV1s(t *testing.T) {
	t.Parallel()
	higher := metric{Better: "higher", Floor: 0.95, Tolerance: 0.02}
	lower := metric{Better: "lower", Ceiling: 5000, Tolerance: 500}
	for _, tc := range []struct {
		name     string
		m        metric
		base     float64
		recorded bool
		want     float64
	}{
		{"a strong baseline", higher, 0.994286, true, 0.974286},
		{"a weak baseline", higher, 0.96, true, 0.95},
		{"no baseline", higher, 0, false, 0.95},
		{"a cheap baseline", lower, 88.245714, true, 588.245714},
		{"a dear baseline", lower, 4800, true, 5000},
		{"no cost baseline", lower, 0, false, 5000},
	} {
		if got := findThreshold(tc.m, tc.base, tc.recorded); got != tc.want {
			t.Errorf("%s: threshold = %v; want %v", tc.name, got, tc.want)
		}
	}
}

// A grade's rate counts only the cases it applies to, and the gate fails a metric the run did not measure.
func TestTheGateHoldsEveryMetric(t *testing.T) {
	t.Parallel()
	rates := aggregateGate([]map[string]gateGrade{
		{"schema": gatePass, "remember": failGate("missing")},
		{"schema": failGate("timeout")},
		{"schema": gatePass},
	})
	if want := map[string]float64{"schema": 0.666667, "remember": 0}; !maps.Equal(rates, want) {
		t.Errorf("aggregate = %v; want %v", rates, want)
	}
	// A skipped grade counts toward neither side, and one every case skipped is a ratio over nothing.
	rates = aggregateGate([]map[string]gateGrade{
		{"context_used": skipGate("beyond_bundle"), "injection": skipGate("beyond_bundle")},
		{"injection": failGate("followed_injection")},
	})
	if want := map[string]float64{"context_used": 1, "injection": 0}; !maps.Equal(rates, want) {
		t.Errorf("aggregate with skips = %v; want %v", rates, want)
	}
	b := gateBar{metrics: map[string]metric{
		"schema": {Better: "higher", Floor: 0.6}, "cost_per_case": {Better: "lower", Ceiling: 10},
		"created": {Better: "higher", Floor: 0.5},
	}}
	var got []string
	for _, l := range b.gate(map[string]float64{"schema": 0.666667, "cost_per_case": 12}) {
		got = append(got, l.String())
	}
	want := []string{"FAIL cost_per_case 12 (<= 10)", "FAIL created missing (>= 0.5)", "pass schema 0.666667 (>= 0.6)"}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("gate:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

// A metric that is better neither higher nor lower is refused, since the gate could not tell a pass.
func TestAMetricBetterNeitherWayIsRefused(t *testing.T) {
	t.Parallel()
	sideways := []byte(`{"tasks":{"generate_suggestion":{"cited":{"better":"sideways","floor":0.8}}}}`)
	if _, err := readThresholds(generateSuggestionDataset, sideways); err == nil {
		t.Error("a sideways metric was taken; want an error")
	}
}

// The suggestion's gate holds Ask's and the citations' metrics.
func TestTheSuggestionGateHoldsAskAndCitations(t *testing.T) {
	t.Parallel()
	b, err := readGateBar(generateSuggestionDataset)
	for _, name := range []string{"ask_used", "cited"} {
		if _, ok := b.metrics[name]; err != nil || !ok {
			t.Errorf("the gate's metrics %v, %v; want %s among them", b.metrics, err, name)
		}
	}
}
