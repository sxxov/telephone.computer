package main

import (
	"context"
	"io"
	"maps"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"telephone.computer/server/llm"
)

// Models are the calls the evals make: the server's gateway, or a test's fake.
type Models interface {
	Extract(ctx context.Context, call llm.Call, input llm.ExtractInput) (llm.ExtractOutput, error)
	Classify(ctx context.Context, call llm.Call, input llm.ClassifyInput) (llm.ClassifyOutput, error)
	Revision(task llm.Task) (model, prompt string)
}

const (
	// concurrency is the cases in flight, as v1's runner kept: a run of 175 cases takes minutes.
	concurrency = 4
	// caseDeadline bounds one case's call, retries included, as v1's runner did.
	caseDeadline = 180 * time.Second
	// tenant is the one content-free tenant every eval call is made for.
	tenant = "eval"
)

// spend is what one case's calls cost, as the gateway's ledger records it.
type spend struct {
	micros, calls, unknown atomic.Int64
}

type spendKey struct{}

// ledger is the gateway's ledger in an eval run: each call's usage goes to the case whose context made it.
func ledger(ctx context.Context, u llm.Usage) {
	s, ok := ctx.Value(spendKey{}).(*spend)
	if !ok {
		return
	}
	s.micros.Add(u.CostMicros)
	s.calls.Add(1)
	if !u.Known {
		s.unknown.Add(1)
	}
}

// record is one graded case.
type record struct {
	head      *header
	grades    map[string]grade
	confusion *confusion
	spend     *spend
}

// evaluate runs every case, at most concurrency at once, and keeps the records in case order.
func evaluate(ctx context.Context, models Models, runID string, cases []evalCase) []record {
	records := make([]record, len(cases))
	var next atomic.Int64
	var wg sync.WaitGroup
	for range concurrency {
		wg.Go(func() {
			for i := int(next.Add(1)) - 1; i < len(cases); i = int(next.Add(1)) - 1 {
				records[i] = runCase(ctx, models, runID, cases[i])
			}
		})
	}
	wg.Wait()
	return records
}

func runCase(ctx context.Context, models Models, runID string, c evalCase) record {
	r := record{head: c.head(), spend: &spend{}}
	ctx, cancel := context.WithTimeout(context.WithValue(ctx, spendKey{}, r.spend), caseDeadline)
	defer cancel()
	r.grades, r.confusion = c.run(ctx, models, llm.Call{Tenant: tenant, Key: "eval." + runID + "." + r.head.ID})
	return r
}

// metricsOf is each grade's pass rate; precision, recall and accuracy when the cases classify; and the cost per case
// in micro-USD.
func metricsOf(records []record) map[string]float64 {
	var grades []map[string]grade
	var matrices []confusion
	micros := int64(0)
	for _, r := range records {
		grades = append(grades, r.grades)
		if r.confusion != nil {
			matrices = append(matrices, *r.confusion)
		}
		micros += r.spend.micros.Load()
	}
	metrics := aggregate(grades)
	if len(matrices) > 0 {
		maps.Copy(metrics, confusionMetrics(matrices))
	}
	metrics["cost_per_case"] = rounded(float64(micros) / float64(max(len(records), 1)))
	return metrics
}

// summary writes the run: what it ran against what the baseline ran, each metric against its threshold, what it
// cost, and each failed grade by case id and code. It holds no content.
func summary(out io.Writer, task string, d dataset, b bar, records []record, verbose bool) bool {
	lines := b.gate(metricsOf(records))
	say(out, "metrics against thresholds (baseline %s, model %s, prompt %s)\n", b.baseline.Status,
		b.baseline.Run.Model, b.baseline.Run.PromptRevision)
	ok := true
	for _, l := range lines {
		say(out, "%s\n", l)
		ok = ok && l.pass
	}
	var micros, calls, unknown int64
	for _, r := range records {
		micros, calls, unknown = micros+r.spend.micros.Load(), calls+r.spend.calls.Load(), unknown+r.spend.unknown.Load()
	}
	say(out, "cost US$%.6f for %d calls, %d with unknown usage\n", float64(micros)/1e6, calls, unknown)
	if verbose {
		for _, lang := range languages {
			metrics := metricsOf(slices.DeleteFunc(slices.Clone(records), func(r record) bool { return r.head.Lang != lang }))
			say(out, "%s:", lang)
			for _, name := range slices.Sorted(maps.Keys(metrics)) {
				say(out, " %s %v", name, metrics[name])
			}
			say(out, "\n")
		}
	}
	for _, r := range records {
		for _, name := range slices.Sorted(maps.Keys(r.grades)) {
			if g := r.grades[name]; !g.pass {
				say(out, "failed %s %s %s\n", r.head.ID, name, g.code)
			}
		}
	}
	if b.baseline.Run.DatasetDigest != d.digest {
		say(out, "note: the %s dataset changed since the baseline was recorded\n", task)
	}
	return ok
}
