package main

import (
	"context"
	"strconv"
	"sync/atomic"
	"testing"

	"telephone.computer/server/llm"
)

// A judge call's cost and count go apart from the task's, its tokens stay out of the task's, and a usage the provider
// did not report counts as unknown either way.
func TestTheLedgerKeepsTheJudgesCallsApart(t *testing.T) {
	t.Parallel()
	s := &spend{}
	ctx := context.WithValue(t.Context(), spendKey{}, s)
	runLedger(ctx, llm.Usage{Task: llm.GenerateSuggestion, Known: true, CostMicros: 10, InputTokens: 100,
		CachedTokens: 40, OutputTokens: 20, ReasoningTokens: 5})
	runLedger(ctx, llm.Usage{Task: llm.JudgeSuggestions, CostMicros: 7, InputTokens: 900, CachedTokens: 400,
		OutputTokens: 90, ReasoningTokens: 50})
	got := [...]int64{s.micros.Load(), s.calls.Load(), s.judgeMicros.Load(), s.judgeCalls.Load(), s.unknown.Load(),
		s.inputTokens.Load(), s.cachedTokens.Load(), s.outputTokens.Load(), s.reasoningTokens.Load()}
	if want := [...]int64{10, 1, 7, 1, 1, 100, 40, 20, 5}; got != want {
		t.Errorf("spend (micros, calls, judge micros, judge calls, unknown, input, cached, output, reasoning) = %v; "+
			"want %v", got, want)
	}
}

// A score's metric is its mean over the cases that have it, and the cases counted for it are those; a grade skipped in
// every case passes over none and is counted over none.
func TestScoresAverageOverTheCasesThatHaveThem(t *testing.T) {
	t.Parallel()
	skipped := skipGate("beyond_bundle")
	records := []gradedCase{
		{runResult: runResult{grades: map[string]gateGrade{"judged": gatePass, "context_used": skipped},
			scores: map[string]float64{"judge_best": 1, "judge_distinctness": 0.5}}, spend: &spend{}},
		{runResult: runResult{grades: map[string]gateGrade{"judged": failGate("no_options"), "context_used": skipped},
			scores: map[string]float64{"judge_best_beyond_bundle": 0.25, "judge_distinctness": 1}}, spend: &spend{}},
	}
	metrics, counts := measureMetrics(records), countMeasured(records)
	for _, tc := range []struct {
		name   string
		metric float64
		count  int
	}{
		{"judge_best", 1, 1},
		{"judge_best_beyond_bundle", 0.25, 1},
		{"judge_distinctness", 0.75, 2},
		{"judged", 0.5, 2},
		{"context_used", 1, 0},
	} {
		if metrics[tc.name] != tc.metric || counts[tc.name] != tc.count {
			t.Errorf("%s: %v over %d cases; want %v over %d", tc.name, metrics[tc.name], counts[tc.name], tc.metric,
				tc.count)
		}
	}
}

// spendingCase is a case whose one call costs what it says, and which records that it ran.
type spendingCase struct {
	datasetHeader
	micros int64
	ran    *atomic.Int64
}

func (c *spendingCase) readHeader() *datasetHeader { return &c.datasetHeader }
func (c *spendingCase) check() error               { return nil }
func (c *spendingCase) countMessages() int         { return 1 }

func (c *spendingCase) run(ctx context.Context, _ *llm.Gateway, _ llm.Call) runResult {
	c.ran.Add(1)
	runLedger(ctx, llm.Usage{Task: llm.GenerateSuggestion, Known: true, CostMicros: c.micros})
	return runResult{grades: map[string]gateGrade{"schema": gatePass}}
}

// A run stops starting cases once its spend reaches runSpendStop, judge included, and says it stopped; the cases it
// ran are the ones summarized. A run under the line runs every case, and one its caller interrupts is not a spend stop.
func TestARunStopsAtItsSpendLine(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		micros      int64
		interrupted bool
		stopped     bool
	}{
		"under the line": {micros: 1_000, stopped: false},
		"over the line":  {micros: runSpendStop / 3, stopped: true},
		"interrupted":    {micros: 1_000, interrupted: true, stopped: false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var ran atomic.Int64
			cases := make([]datasetCase, 40)
			for i := range cases {
				cases[i] = &spendingCase{datasetHeader: datasetHeader{ID: "en-" + strconv.Itoa(i)}, micros: tc.micros,
					ran: &ran}
			}
			ctx, cancel := context.WithCancel(t.Context())
			if tc.interrupted {
				cancel()
			}
			defer cancel()
			records, stopped := runCases(ctx, nil, "run", cases)
			if stopped != tc.stopped || int64(len(records)) != ran.Load() {
				t.Fatalf("stopped %v after %d records of %d run; want stopped %v", stopped, len(records), ran.Load(),
					tc.stopped)
			}
			if tc.stopped && (ran.Load() >= int64(len(cases)) || ran.Load() > 3+concurrency) {
				t.Errorf("%d cases ran; want the run stopped within the cases in flight after the third", ran.Load())
			}
			if !tc.stopped && !tc.interrupted && ran.Load() != int64(len(cases)) {
				t.Errorf("%d cases ran; want all %d", ran.Load(), len(cases))
			}
		})
	}
}

// cited is a share of options over the whole run, not a mean of cases: two cases of one and three stating options make
// four, of which three cite. A run with no such option measures 1 over none.
func TestCitedIsAShareOfOptions(t *testing.T) {
	t.Parallel()
	records := []gradedCase{
		{runResult: runResult{cited: &citedCount{stating: 1, citing: 0}}, spend: &spend{}},
		{runResult: runResult{cited: &citedCount{stating: 3, citing: 3}}, spend: &spend{}},
		{runResult: runResult{}, spend: &spend{}},
	}
	if got, n := measureMetrics(records)["cited"], countMeasured(records)["cited"]; got != 0.75 || n != 4 {
		t.Errorf("cited %v over %d options; want 0.75 over 4", got, n)
	}
	none := []gradedCase{{runResult: runResult{cited: &citedCount{}}, spend: &spend{}}}
	if got := measureMetrics(none)["cited"]; got != 1 {
		t.Errorf("cited over no option %v; want 1", got)
	}
}
