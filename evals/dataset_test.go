package main

import (
	"slices"
	"testing"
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
