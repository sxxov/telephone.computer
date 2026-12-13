package main

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"telephone.computer/server/llm"
	"telephone.computer/shared/sensitive"
)

// A baseline is written in v1's RecordedBaseline shape, key for key, with the metrics the thresholds gate and no
// other, and a judge that is null for a task without one.
func TestABaselineIsV1sShapeWithItsGatedMetricsAlone(t *testing.T) {
	t.Parallel()
	gated := []string{"schema", "cited"}
	d := dataset{cases: make([]datasetCase, 3), digest: "d1"}
	for name, judge := range map[string]*baselineRevision{"judged": {model: "luna", prompt: "j1"}, "unjudged": nil} {
		path := filepath.Join(t.TempDir(), "b.json")
		b := recordBaseline(generateSuggestionDataset, "r1", d, baselineRevision{model: "luna", prompt: "p1"}, judge,
			map[string]float64{"schema": 1, "cited": 0.9, "searches_per_answer": 1.5}, gated, 1_500, 500, 0)
		if err := writeBaseline(path, b); err != nil {
			t.Fatal(err)
		}
		var top struct {
			Run map[string]json.RawMessage `json:"run"`
		}
		var keys map[string]json.RawMessage
		var cost, metrics map[string]any
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if json.Unmarshal(data, &keys) != nil || json.Unmarshal(data, &top) != nil ||
			json.Unmarshal(top.Run["cost"], &cost) != nil || json.Unmarshal(top.Run["metrics"], &metrics) != nil {
			t.Fatalf("%s: the baseline is no JSON object", name)
		}
		for _, want := range []struct {
			of   string
			got  []string
			keys []string
		}{
			{"the file", slices.Sorted(maps.Keys(keys)), []string{"note", "run", "status", "task"}},
			{"run", slices.Sorted(maps.Keys(top.Run)), []string{"cases", "cost", "datasetDigest", "judgeModel",
				"judgePromptRevision", "metrics", "model", "promptRevision", "runId"}},
			{"cost", slices.Sorted(maps.Keys(cost)), []string{"generationMicros", "judgeMicros", "totalUsd",
				"unknownUsageCalls"}},
			{"metrics", slices.Sorted(maps.Keys(metrics)), []string{"cited", "schema"}},
		} {
			if !slices.Equal(want.got, want.keys) {
				t.Errorf("%s: %s's keys %q; want %q", name, want.of, want.got, want.keys)
			}
		}
		if judged := string(top.Run["judgeModel"]) != "null"; judged != (judge != nil) || cost["totalUsd"] != "0.002000" {
			t.Errorf("%s: judge %s, total %v; want a judge only when one ran, and US$0.002000", name,
				top.Run["judgeModel"], cost["totalUsd"])
		}
	}
}

// The judge a suggestion baseline names is the one the evals hold: its prompt's revision is v1's, the one every
// baseline recorded before the Go runner named; a task no judge scores names none.
func TestABaselinesJudgeIsTheEvalsOwn(t *testing.T) {
	t.Parallel()
	models := llm.New(&http.Client{}, sensitive.NewSecret("key"), func(context.Context, llm.Usage) {})
	if j := readBaselineJudge(models, generateSuggestionDataset); j == nil || j.prompt != "3d8b649d18f3" || j.model == "" {
		t.Errorf("judge %+v; want a model and v1's revision 3d8b649d18f3", j)
	}
	if j := readBaselineJudge(models, extractWindowDataset); j != nil {
		t.Errorf("extract_window's judge %+v; want none", j)
	}
}
