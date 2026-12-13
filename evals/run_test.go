package main

import (
	"context"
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
