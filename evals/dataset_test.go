package main

import (
	"slices"
	"strings"
	"testing"

	"telephone.computer/server/llm"
)

// The datasets are v1's: every line decodes strictly and passes its checks, and each task's digest is the one its
// baseline was recorded on.
func TestTheDatasetsAreTheBaselines(t *testing.T) {
	t.Parallel()
	for _, task := range []string{extractWindowDataset, classifyReplyabilityDataset, generateSuggestionDataset} {
		d, err := loadTaskDataset(task)
		if err != nil {
			t.Fatal(err)
		}
		b, err := readGateBar(task)
		if err != nil {
			t.Fatal(err)
		}
		if b.baseline.Status != "recorded" || b.baseline.Run.DatasetDigest != d.digest {
			t.Errorf("%s: dataset %s, baseline %s on %s", task, d.digest, b.baseline.Status, b.baseline.Run.DatasetDigest)
		}
		if !slices.ContainsFunc(d.cases, func(c datasetCase) bool { return c.readHeader().Lang == "ms" }) {
			t.Errorf("%s: no ms case", task)
		}
	}
}

// The ask cases are read from their own folder, so v1's files, which v1's frozen scripts still parse and refuse an
// ask in, hold none.
func TestTheAskCasesAreReadFromTheirOwnFolder(t *testing.T) {
	t.Parallel()
	d, err := loadTaskDataset(generateSuggestionDataset)
	if err != nil {
		t.Fatal(err)
	}
	asked := 0
	for _, c := range d.cases {
		if c.(*suggestionCase).Input.Ask != "" {
			asked++
		}
	}
	if asked == 0 {
		t.Error("no ask case was read")
	}
	for _, lang := range llm.Languages {
		data, err := datasetFiles.ReadFile("datasets/generate_suggestion/" + lang + ".jsonl")
		if err != nil || strings.Contains(string(data), `"ask":`) {
			t.Errorf("v1's %s file holds an ask, or is unread: %v", lang, err)
		}
	}
}
