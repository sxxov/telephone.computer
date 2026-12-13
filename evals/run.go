package main

import (
	"cmp"
	"context"
	"io"
	"maps"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"telephone.computer/server/llm"
)

const (
	// concurrency is the cases in flight, as v1's runner kept: a run of 175 cases takes minutes.
	concurrency = 4
	// caseDeadline bounds one case's call, retries included, as v1's runner did.
	caseDeadline = 180 * time.Second
	// tenant is the one content-free tenant every eval call is made for.
	tenant = "eval"
)

// spend is what one case's calls cost, as the gateway's ledger records it, with the tokens that explain the cost: the
// judge's calls apart, since a task's cost_per_case is what the product would pay, which never includes a judge. Its
// task calls are counted apart from its embeddings too, since an answer's calls vary with its searches.
type spend struct {
	micros, calls, unknown, judgeMicros, judgeCalls, taskCalls atomic.Int64
	inputTokens, cachedTokens, outputTokens, reasoningTokens   atomic.Int64
}

type spendKey struct{}

// runSpendStop is where a paid run stops starting cases and cancels the ones in flight, in micro-USD, judge included:
// below the owner's US$1 a run (H12) by more than the cases in flight can add before they end.
const runSpendStop = 900_000

// runBudget is a run's spend so far, which every case's calls add to, and the cancel that stops the run at
// runSpendStop.
type runBudget struct {
	micros atomic.Int64
	stop   context.CancelFunc
}

type budgetKey struct{}

// runLedger is the gateway's ledger in an eval run: each call's usage goes to the case whose context made it, and to
// the run's budget, which stops the run once it reaches runSpendStop.
func runLedger(ctx context.Context, u llm.Usage) {
	if b, ok := ctx.Value(budgetKey{}).(*runBudget); ok && b.micros.Add(u.CostMicros) >= runSpendStop {
		b.stop()
	}
	s, ok := ctx.Value(spendKey{}).(*spend)
	if !ok {
		return
	}
	if u.Task != llm.Embed && u.Task != llm.JudgeSuggestions {
		s.taskCalls.Add(1)
	}
	if u.Task == llm.JudgeSuggestions {
		s.judgeMicros.Add(u.CostMicros)
		s.judgeCalls.Add(1)
	} else {
		s.micros.Add(u.CostMicros)
		s.calls.Add(1)
		s.inputTokens.Add(u.InputTokens)
		s.cachedTokens.Add(u.CachedTokens)
		s.outputTokens.Add(u.OutputTokens)
		s.reasoningTokens.Add(u.ReasoningTokens)
	}
	if !u.Known {
		s.unknown.Add(1)
	}
}

// runResult is what one case's run measured: its grades, each a pass rate over the run; its scores, each a mean over
// the cases that have it; when the task classifies, its confusion matrix; and when its options state a recall fact,
// how many cite its memory.
type runResult struct {
	grades    map[string]gateGrade
	scores    map[string]float64
	confusion *replyabilityConfusion
	cited     *citedCount
}

type gradedCase struct {
	runResult
	head *datasetHeader
	// messages are the messages the case's call showed, which cost per 1,000 messages divides by.
	messages int
	spend    *spend
}

// runCases runs every case, concurrency at a time, until the run's spend reaches runSpendStop: then the cases in
// flight are cancelled and no other starts. It returns the cases run, and whether the spend stopped the run.
func runCases(ctx context.Context, models *llm.Gateway, runID string, cases []datasetCase) ([]gradedCase, bool) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	budget := &runBudget{stop: cancel}
	ctx = context.WithValue(ctx, budgetKey{}, budget)
	records := make([]gradedCase, len(cases))
	var next atomic.Int64
	var wg sync.WaitGroup
	for range concurrency {
		wg.Go(func() {
			for i := int(next.Add(1)) - 1; i < len(cases) && ctx.Err() == nil; i = int(next.Add(1)) - 1 {
				records[i] = runCase(ctx, models, runID, cases[i])
			}
		})
	}
	wg.Wait()
	stopped := budget.micros.Load() >= runSpendStop
	return slices.DeleteFunc(records, func(r gradedCase) bool { return r.head == nil }), stopped
}

func runCase(ctx context.Context, models *llm.Gateway, runID string, c datasetCase) gradedCase {
	r := gradedCase{head: c.readHeader(), messages: c.countMessages(), spend: &spend{}}
	ctx, cancel := context.WithTimeout(context.WithValue(ctx, spendKey{}, r.spend), caseDeadline)
	defer cancel()
	r.runResult = c.run(ctx, models, llm.Call{Tenant: tenant, Key: "eval." + runID + "." + r.head.ID})
	return r
}

// measureMetrics returns each grade's pass rate; each score's mean over the cases that have it; precision, recall and
// accuracy when the cases classify; and the cost per case in micro-USD, the judge's left out.
func measureMetrics(records []gradedCase) map[string]float64 {
	var grades []map[string]gateGrade
	var matrices []replyabilityConfusion
	var cited *citedCount
	sums, counts := map[string]float64{}, map[string]int{}
	micros := int64(0)
	for _, r := range records {
		grades = append(grades, r.grades)
		if r.confusion != nil {
			matrices = append(matrices, *r.confusion)
		}
		if r.cited != nil {
			cited = cmp.Or(cited, &citedCount{})
			cited.stating += r.cited.stating
			cited.citing += r.cited.citing
		}
		for name, v := range r.scores {
			sums[name] += v
			counts[name]++
		}
		micros += r.spend.micros.Load()
	}
	metrics := aggregateGate(grades)
	for name, sum := range sums {
		metrics[name] = roundGateMetric(sum / float64(counts[name]))
	}
	if len(matrices) > 0 {
		maps.Copy(metrics, measureReplyabilityConfusion(matrices))
	}
	// cited is a share of options, not of cases: an option stating a recall fact, over all the cases, that cites its
	// memory. Over no such option it is 1, as a rate over nothing is.
	if cited != nil {
		metrics["cited"] = 1
		if cited.stating > 0 {
			metrics["cited"] = roundGateMetric(float64(cited.citing) / float64(cited.stating))
		}
	}
	metrics["cost_per_case"] = roundGateMetric(float64(micros) / float64(max(len(records), 1)))
	return metrics
}

// spendTotals is a run's spend, summed over its cases, and the messages its calls showed.
type spendTotals struct {
	micros, calls, unknown, judgeMicros, judgeCalls, inputTokens, cachedTokens, outputTokens, reasoningTokens int64
	messages                                                                                                  int64
}

func sumSpend(records []gradedCase) spendTotals {
	var t spendTotals
	for _, r := range records {
		s := r.spend
		t.micros += s.micros.Load()
		t.calls += s.calls.Load()
		t.unknown += s.unknown.Load()
		t.judgeMicros += s.judgeMicros.Load()
		t.judgeCalls += s.judgeCalls.Load()
		t.inputTokens += s.inputTokens.Load()
		t.cachedTokens += s.cachedTokens.Load()
		t.outputTokens += s.outputTokens.Load()
		t.reasoningTokens += s.reasoningTokens.Load()
		t.messages += int64(r.messages)
	}
	return t
}

// countMeasured returns how many cases each grade and score measured, a skipped grade's cases left out.
func countMeasured(records []gradedCase) map[string]int {
	counts := map[string]int{}
	for _, r := range records {
		for name, g := range r.grades {
			if !g.skipped {
				counts[name]++
			} else if _, ok := counts[name]; !ok {
				counts[name] = 0
			}
		}
		for name := range r.scores {
			counts[name]++
		}
		if r.cited != nil {
			counts["cited"] += r.cited.stating
		}
	}
	return counts
}

// summarizeRun writes the run: what it ran against what the baseline ran, each metric against its threshold and the
// ones no threshold gates, how many cases each measured, what it cost, and each failed grade by case id and code. It
// holds no content.
func summarizeRun(out io.Writer, task string, d dataset, b gateBar, records []gradedCase, verbose bool) bool {
	metrics := measureMetrics(records)
	lines := b.gate(metrics)
	say(out, "metrics against thresholds (baseline %s, model %s, prompt %s)\n", b.baseline.Status,
		b.baseline.Run.Model, b.baseline.Run.PromptRevision)
	ok := true
	for _, l := range lines {
		say(out, "%s\n", l)
		ok = ok && l.pass
	}
	for _, name := range slices.Sorted(maps.Keys(metrics)) {
		if _, gated := b.metrics[name]; !gated {
			say(out, "measured, not gated: %s %v\n", name, metrics[name])
		}
	}
	measured := countMeasured(records)
	say(out, "cases measured:")
	for _, name := range slices.Sorted(maps.Keys(measured)) {
		say(out, " %s %d", name, measured[name])
	}
	say(out, "\n")
	t := sumSpend(records)
	say(out, "cost US$%.6f: the task's US$%.6f for %d calls and the judge's US$%.6f for %d; %d calls with unknown usage\n",
		float64(t.micros+t.judgeMicros)/1e6, float64(t.micros)/1e6, t.calls, float64(t.judgeMicros)/1e6, t.judgeCalls,
		t.unknown)
	perCase := func(n int64) float64 { return roundGateMetric(float64(n) / float64(max(len(records), 1))) }
	say(out, "tokens per case: input %v (cached %v), output %v (reasoning %v)\n", perCase(t.inputTokens),
		perCase(t.cachedTokens), perCase(t.outputTokens), perCase(t.reasoningTokens))
	say(out, "cost per 1,000 messages shown: %v micro-USD over %d messages\n",
		roundGateMetric(float64(t.micros)*1000/float64(max(t.messages, 1))), t.messages)
	if verbose {
		for _, lang := range llm.Languages {
			metrics := measureMetrics(slices.DeleteFunc(slices.Clone(records), func(r gradedCase) bool { return r.head.Lang != lang }))
			say(out, "%s:", lang)
			for _, name := range slices.Sorted(maps.Keys(metrics)) {
				say(out, " %s %v", name, metrics[name])
			}
			say(out, "\n")
		}
		for _, r := range records {
			for _, name := range slices.Sorted(maps.Keys(r.scores)) {
				if strings.HasPrefix(name, "judge_") || name == "recall_judge" {
					say(out, "score %s %s %.6f\n", r.head.ID, name, r.scores[name])
				}
			}
			say(out, "answer %s calls %d searches %v seconds %.3f micros %d\n", r.head.ID, r.spend.taskCalls.Load(),
				r.scores["searches_per_answer"], r.scores["answer_seconds"], r.spend.micros.Load())
		}
	}
	for _, r := range records {
		for _, name := range slices.Sorted(maps.Keys(r.grades)) {
			if g := r.grades[name]; !g.pass && !g.skipped {
				say(out, "failed %s %s %s\n", r.head.ID, name, g.code)
			}
		}
	}
	if b.baseline.Run.DatasetDigest != d.digest {
		say(out, "note: the %s dataset changed since the baseline was recorded\n", task)
	}
	return ok
}

// buildRunBaseline is the run as the task's baseline: the metrics b gates, and what the run spent.
func buildRunBaseline(task, runID string, d dataset, ran baselineRevision, judge *baselineRevision, b gateBar,
	records []gradedCase,
) baseline {
	t := sumSpend(records)
	return buildBaseline(task, runID, d, ran, judge, measureMetrics(records), slices.Collect(maps.Keys(b.metrics)),
		t.micros, t.judgeMicros, t.unknown)
}
