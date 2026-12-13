package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"slices"

	"telephone.computer/server/llm"
)

// baseline is evals/baselines/<task>.json as v1's RecordedBaseline declares it, key for key, since v1's parser rejects
// any other key outside run.metrics: a recorded run's metrics, what it ran, and what it cost. The gate reads it, and
// -write-baseline writes it.
type baseline struct {
	Task   string      `json:"task"`
	Status string      `json:"status"`
	Note   string      `json:"note"`
	Run    baselineRun `json:"run"`
}

type baselineRun struct {
	RunID               string             `json:"runId"`
	Model               string             `json:"model"`
	PromptRevision      string             `json:"promptRevision"`
	JudgeModel          *string            `json:"judgeModel"`
	JudgePromptRevision *string            `json:"judgePromptRevision"`
	DatasetDigest       string             `json:"datasetDigest"`
	Cases               int                `json:"cases"`
	Metrics             map[string]float64 `json:"metrics"`
	Cost                baselineCost       `json:"cost"`
}

type baselineCost struct {
	GenerationMicros  int64  `json:"generationMicros"`
	JudgeMicros       int64  `json:"judgeMicros"`
	TotalUSD          string `json:"totalUsd"`
	UnknownUsageCalls int64  `json:"unknownUsageCalls"`
}

// baselinesFolder is where -write-baseline writes, from the checkout's root, where mise runs the evals.
const baselinesFolder = "evals/baselines/"

// baselineRevision is the model and prompt a run's calls of one task used.
type baselineRevision struct{ model, prompt string }

// recordBaseline is a run's baseline: what ran, and the metrics the task's thresholds gate, so a metric measured only
// to be reported, such as searches per answer, stays out. The judge is null for a task that has none.
func recordBaseline(task, runID string, d dataset, ran baselineRevision, judge *baselineRevision,
	metrics map[string]float64, gated []string, generationMicros, judgeMicros, unknownCalls int64,
) baseline {
	recorded := maps.Clone(metrics)
	maps.DeleteFunc(recorded, func(name string, _ float64) bool { return !slices.Contains(gated, name) })
	run := baselineRun{RunID: runID, Model: ran.model, PromptRevision: ran.prompt, DatasetDigest: d.digest,
		Cases: len(d.cases), Metrics: recorded,
		Cost: baselineCost{GenerationMicros: generationMicros, JudgeMicros: judgeMicros,
			TotalUSD: fmt.Sprintf("%.6f", float64(generationMicros+judgeMicros)/1e6), UnknownUsageCalls: unknownCalls}}
	if judge != nil {
		run.JudgeModel, run.JudgePromptRevision = &judge.model, &judge.prompt
	}
	return baseline{Task: task, Status: "recorded", Run: run,
		Note: "Recorded by `mise run eval -- -task " + task + " -write-baseline` (paid; C92)."}
}

// readBaselineJudge is the judge that scores a task's cases, as a baseline names it: its model, and its prompt's
// revision, the first hex digits of the prompt's SHA-256 as v1's were, since the evals hold the judge's prompt and the
// gateway names no revision for it. nil for a task no judge scores.
func readBaselineJudge(models *llm.Gateway, task string) *baselineRevision {
	if task != generateSuggestionDataset {
		return nil
	}
	model, _ := models.ReadRevision(llm.JudgeSuggestions)
	sum := sha256.Sum256([]byte(judgeSuggestionsPrompt))
	return &baselineRevision{model: model, prompt: hex.EncodeToString(sum[:])[:judgeRevisionLength]}
}

// judgeRevisionLength is how many hex digits name the judge's prompt, as many as v1's.
const judgeRevisionLength = 12

// writeBaseline writes b to path as v1's writeJson did: two spaces an indent, and a newline at the end.
func writeBaseline(path string, b baseline) error {
	data, err := json.MarshalIndent(b, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o644)
}
