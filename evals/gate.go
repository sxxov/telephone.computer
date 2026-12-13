package main

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"slices"
)

// gateGrade is a deterministic grade: a pass, or a content-free failure code. A skipped grade is one the case is
// measured by elsewhere, named by its code: it counts toward neither side of the rate.
type gateGrade struct {
	pass, skipped bool
	code          string
}

var gatePass = gateGrade{pass: true, code: "ok"}

func failGate(code string) gateGrade { return gateGrade{code: code} }

func skipGate(code string) gateGrade { return gateGrade{skipped: true, code: code} }

// roundGateMetric rounds a metric to six decimals, so thresholds compare without float noise.
func roundGateMetric(v float64) float64 { return math.Round(v*1e6) / 1e6 }

// aggregateGate turns each grade into its pass rate over the cases it applies to. A grade every case skipped is a
// ratio over nothing, which is 1, as measureReplyabilityConfusion's are.
func aggregateGate(all []map[string]gateGrade) map[string]float64 {
	passed, applied := map[string]int{}, map[string]int{}
	for _, grades := range all {
		for name, g := range grades {
			if g.skipped {
				if _, ok := applied[name]; !ok {
					applied[name] = 0
				}
				continue
			}
			applied[name]++
			if g.pass {
				passed[name]++
			}
		}
	}
	rates := map[string]float64{}
	for name, n := range applied {
		rates[name] = 1
		if n > 0 {
			rates[name] = roundGateMetric(float64(passed[name]) / float64(n))
		}
	}
	return rates
}

// metric is one metric's line of a thresholds file.
type metric struct {
	Better    string  `json:"better"`
	Floor     float64 `json:"floor"`
	Ceiling   float64 `json:"ceiling"`
	Tolerance float64 `json:"tolerance"`
	Rationale string  `json:"rationale"`
}

type gateBar struct {
	metrics  map[string]metric
	baseline baseline
}

// thresholdFiles hold the metrics' lines: v1's, and the metrics v1's frozen checks must not see, since they require
// their own metrics to equal thresholds.json's. A metric is named in one file only.
var thresholdFiles = []string{"thresholds.json", "thresholds.added.json"}

func readGateBar(task string) (gateBar, error) {
	b := gateBar{metrics: map[string]metric{}}
	for _, file := range thresholdFiles {
		data, err := datasetFiles.ReadFile(file)
		if err == nil {
			err = addThresholds(b.metrics, task, data)
		}
		if err != nil {
			return b, fmt.Errorf("%s: %w", file, err)
		}
	}
	if len(b.metrics) == 0 {
		return b, fmt.Errorf("no thresholds file has %s", task)
	}
	data, err := datasetFiles.ReadFile("baselines/" + task + ".json")
	if err == nil {
		err = json.Unmarshal(data, &b.baseline)
	}
	if err != nil {
		return b, fmt.Errorf("baselines/%s.json: %w", task, err)
	}
	return b, nil
}

// addThresholds adds the task's metrics in one thresholds file's data to metrics, which holds those of the files read
// before it; a metric they already name is an error, so no file overrides another.
func addThresholds(metrics map[string]metric, task string, data []byte) error {
	var all struct {
		Tasks map[string]map[string]metric `json:"tasks"`
	}
	if err := json.Unmarshal(data, &all); err != nil {
		return err
	}
	for name, m := range all.Tasks[task] {
		if m.Better != "higher" && m.Better != "lower" {
			return fmt.Errorf("%s.%s is better neither higher nor lower", task, name)
		}
		if _, named := metrics[name]; named {
			return fmt.Errorf("%s.%s is named in another thresholds file too", task, name)
		}
		metrics[name] = m
	}
	return nil
}

// readRecorded returns the baseline's metrics, when a run recorded them.
func (b gateBar) readRecorded() map[string]float64 {
	if b.baseline.Status != "recorded" {
		return nil
	}
	return b.baseline.Run.Metrics
}

// findThreshold returns max(baseline - tolerance, floor) when higher is better and min(baseline + tolerance, ceiling)
// when lower is, so a weak baseline never lowers the bar; without a baseline, the floor or the ceiling.
func findThreshold(m metric, base float64, recorded bool) float64 {
	if m.Better == "higher" {
		if !recorded {
			return roundGateMetric(m.Floor)
		}
		return roundGateMetric(max(base-m.Tolerance, m.Floor))
	}
	if !recorded {
		return roundGateMetric(m.Ceiling)
	}
	return roundGateMetric(min(base+m.Tolerance, m.Ceiling))
}

type metricLine struct {
	name      string
	higher    bool
	value     float64
	measured  bool
	threshold float64
	pass      bool
}

// gate holds every metric of the task's thresholds to its threshold, in order of name; a metric the run did not
// measure fails.
func (b gateBar) gate(values map[string]float64) []metricLine {
	base := b.readRecorded()
	var lines []metricLine
	for _, name := range slices.Sorted(maps.Keys(b.metrics)) {
		m := b.metrics[name]
		recorded, ok := base[name]
		l := metricLine{name: name, higher: m.Better == "higher", threshold: findThreshold(m, recorded, ok)}
		l.value, l.measured = values[name]
		l.pass = l.measured && (l.higher && l.value >= l.threshold || !l.higher && l.value <= l.threshold)
		lines = append(lines, l)
	}
	return lines
}

func (l metricLine) String() string {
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
