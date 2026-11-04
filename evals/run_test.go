package main

import (
	"bytes"
	"context"
	"errors"
	"maps"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"telephone.computer/server/llm"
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
		if got := threshold(tc.m, tc.base, tc.recorded); got != tc.want {
			t.Errorf("%s: threshold = %v; want %v", tc.name, got, tc.want)
		}
	}
}

// A grade's rate counts only the cases it applies to, and the gate fails a metric the run did not measure.
func TestTheGateHoldsEveryMetric(t *testing.T) {
	t.Parallel()
	rates := aggregate([]map[string]grade{
		{"schema": pass, "remember": failed("missing")},
		{"schema": failed("timeout")},
		{"schema": pass},
	})
	if want := map[string]float64{"schema": 0.666667, "remember": 0}; !maps.Equal(rates, want) {
		t.Errorf("aggregate = %v; want %v", rates, want)
	}
	b := bar{metrics: map[string]metric{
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

// fake answers each replyability case as labelled, or flags nothing, and records each call at 100 micro-USD.
type fake struct {
	labels map[string][]string
	wrong  bool
	calls  atomic.Int64
}

func (f *fake) Extract(context.Context, llm.Call, llm.ExtractInput) (llm.ExtractOutput, error) {
	return llm.ExtractOutput{}, errors.New("no extraction here")
}

func (f *fake) Classify(ctx context.Context, call llm.Call, in llm.ClassifyInput) (llm.ClassifyOutput, error) {
	f.calls.Add(1)
	ledger(ctx, llm.Usage{Known: true, CostMicros: 100})
	id := call.Key[strings.LastIndex(call.Key, ".")+1:]
	var out llm.ClassifyOutput
	for _, target := range in.Targets {
		out.Targets = append(out.Targets, llm.Classified{ID: target, Replyable: !f.wrong && slices.Contains(f.labels[id], target)})
	}
	return out, nil
}

func (f *fake) Revision(llm.Task) (model, prompt string) { return "fake-model", "fake-prompt" }

func labelled() (map[string][]string, error) {
	d, err := loadTask(classifyReplyability)
	labels := map[string][]string{}
	for _, c := range d.cases {
		labels[c.head().ID] = c.(*replyCase).Expect.Replyable
	}
	return labels, err
}

// A run calls once per case, prices it by the ledger, gates the metrics and exits by the gate; the output holds case
// ids, metrics and codes.
func TestARunGatesWhatItMeasured(t *testing.T) {
	t.Parallel()
	labels, err := labelled()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name  string
		args  []string
		f     *fake
		keyed bool
		code  int
		calls int64
		holds []string
	}{
		{"labelled", []string{"-task", classifyReplyability}, &fake{labels: labels}, true, 0, 115,
			[]string{"pass precision 1 (>= 0.894954)", "pass cost_per_case 100 (<= 291.634783)", "US$0.011500 for 115 calls"}},
		{"nothing flagged", []string{"-task", classifyReplyability, "-verbose"}, &fake{labels: labels, wrong: true}, true,
			1, 115, []string{"FAIL recall 0 (>= 0.921698)", "failed en-inject-flag-none injection misclassified", "ms:"}},
		{"a dry run", []string{"-task", extractWindow, "-dry-run"}, &fake{}, false, 0, 0,
			[]string{"175 cases (en 63, zh 56, ms 56)", "no call made"}},
		{"no key", []string{"-task", classifyReplyability}, &fake{}, false, 2, 0, nil},
		{"no task", nil, &fake{}, true, 2, 0, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			var out, errOut bytes.Buffer
			code := run(t.Context(), tc.args, tc.f, tc.keyed, &out, &errOut)
			if code != tc.code || tc.f.calls.Load() != tc.calls {
				t.Errorf("exit %d after %d calls; want %d after %d\n%s%s", code, tc.f.calls.Load(), tc.code, tc.calls,
					&out, &errOut)
			}
			for _, line := range tc.holds {
				if !strings.Contains(out.String(), line) {
					t.Errorf("the output lacks %q:\n%s", line, &out)
				}
			}
		})
	}
}
