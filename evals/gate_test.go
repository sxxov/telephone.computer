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

// The gate's metrics are both thresholds files' together, and a metric named in both is an error, so neither file
// overrides the other.
func TestAMetricNamedInBothThresholdsFilesIsRefused(t *testing.T) {
	t.Parallel()
	metrics := map[string]metric{}
	v1 := []byte(`{"tasks":{"generate_suggestion":{"schema":{"better":"higher","floor":0.95}}}}`)
	added := []byte(`{"tasks":{"generate_suggestion":{"cited":{"better":"higher","floor":0.8}}}}`)
	if err := addThresholds(metrics, generateSuggestionDataset, v1); err != nil {
		t.Fatal(err)
	}
	if err := addThresholds(metrics, generateSuggestionDataset, added); err != nil || len(metrics) != 2 {
		t.Errorf("metrics %v, %v; want schema and cited", metrics, err)
	}
	if err := addThresholds(metrics, generateSuggestionDataset, added); err == nil {
		t.Error("cited named twice was taken; want an error")
	}
	b, err := readGateBar(generateSuggestionDataset)
	if _, ok := b.metrics["ask_used"]; err != nil || !ok {
		t.Errorf("the gate's metrics %v, %v; want thresholds.added.json's ask_used among them", b.metrics, err)
	}
}
