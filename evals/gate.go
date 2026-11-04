package main

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"slices"
)

// grade is a deterministic grade: a pass, or a content-free failure code.
type grade struct {
	pass bool
	code string
}

var pass = grade{pass: true, code: "ok"}

func failed(code string) grade { return grade{code: code} }

// rounded is a metric to six decimals, so thresholds compare without float noise.
func rounded(v float64) float64 { return math.Round(v*1e6) / 1e6 }

// aggregate turns each grade into its pass rate over the cases it applies to.
func aggregate(all []map[string]grade) map[string]float64 {
	passed, applied := map[string]int{}, map[string]int{}
	for _, grades := range all {
		for name, g := range grades {
			applied[name]++
			if g.pass {
				passed[name]++
			}
		}
	}
	rates := map[string]float64{}
	for name, n := range applied {
		rates[name] = rounded(float64(passed[name]) / float64(n))
	}
	return rates
}

// metric is one metric's line of evals/thresholds.json.
type metric struct {
	Better    string  `json:"better"`
	Floor     float64 `json:"floor"`
	Ceiling   float64 `json:"ceiling"`
	Tolerance float64 `json:"tolerance"`
	Rationale string  `json:"rationale"`
}

// baseline is what the gate reads of evals/baselines/<task>.json: a recorded run's metrics, and what it ran.
type baseline struct {
	Status string `json:"status"`
	Run    struct {
		Model          string             `json:"model"`
		PromptRevision string             `json:"promptRevision"`
		DatasetDigest  string             `json:"datasetDigest"`
		Metrics        map[string]float64 `json:"metrics"`
	} `json:"run"`
}

// bar is a task's metrics and its baseline.
type bar struct {
	metrics  map[string]metric
	baseline baseline
}

// barFor reads task's thresholds and baseline.
func barFor(task string) (bar, error) {
	var b bar
	var all struct {
		Tasks map[string]map[string]metric `json:"tasks"`
	}
	data, err := files.ReadFile("thresholds.json")
	if err == nil {
		err = json.Unmarshal(data, &all)
	}
	if err != nil {
		return b, fmt.Errorf("thresholds.json: %w", err)
	}
	b.metrics = all.Tasks[task]
	for name, m := range b.metrics {
		if m.Better != "higher" && m.Better != "lower" {
			return b, fmt.Errorf("thresholds.json: %s.%s is better neither higher nor lower", task, name)
		}
	}
	if len(b.metrics) == 0 {
		return b, fmt.Errorf("thresholds.json has no %s", task)
	}
	data, err = files.ReadFile("baselines/" + task + ".json")
	if err == nil {
		err = json.Unmarshal(data, &b.baseline)
	}
	if err != nil {
		return b, fmt.Errorf("baselines/%s.json: %w", task, err)
	}
	return b, nil
}

// recorded is the baseline's metrics, when a run recorded them.
func (b bar) recorded() map[string]float64 {
	if b.baseline.Status != "recorded" {
		return nil
	}
	return b.baseline.Run.Metrics
}

// threshold is max(baseline - tolerance, floor) when higher is better and min(baseline + tolerance, ceiling) when
// lower is, so a weak baseline never lowers the bar; without a baseline, the floor or the ceiling.
func threshold(m metric, base float64, recorded bool) float64 {
	if m.Better == "higher" {
		if !recorded {
			return rounded(m.Floor)
		}
		return rounded(max(base-m.Tolerance, m.Floor))
	}
	if !recorded {
		return rounded(m.Ceiling)
	}
	return rounded(min(base+m.Tolerance, m.Ceiling))
}

// line is one metric against its threshold.
type line struct {
	name      string
	higher    bool
	value     float64
	measured  bool
	threshold float64
	pass      bool
}

// gate holds every metric of the task's thresholds to its threshold, in order of name; a metric the run did not
// measure fails.
func (b bar) gate(values map[string]float64) []line {
	base := b.recorded()
	var lines []line
	for _, name := range slices.Sorted(maps.Keys(b.metrics)) {
		m := b.metrics[name]
		recorded, ok := base[name]
		l := line{name: name, higher: m.Better == "higher", threshold: threshold(m, recorded, ok)}
		l.value, l.measured = values[name]
		l.pass = l.measured && (l.higher && l.value >= l.threshold || !l.higher && l.value <= l.threshold)
		lines = append(lines, l)
	}
	return lines
}

func (l line) String() string {
	verdict, op, value := "pass", "<=", "missing"
	if !l.pass {
		verdict = "FAIL"
	}
	if l.higher {
		op = ">="
	}
	if l.measured {
		value = fmt.Sprint(l.value)
	}
	return fmt.Sprintf("%s %s %s (%s %v)", verdict, l.name, value, op, l.threshold)
}
