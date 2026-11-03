package main

import (
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/connector-runtime/replay"
)

// -approve stamps a recording only beside the report of a run that closed
// and lost nothing. An observation lost at the end leaves no gap in the line
// numbers for the review to see; the report's count is its one trace.
func TestApproveNeedsACleanRecorderReport(t *testing.T) {
	recording, _, err := replay.ReadCase(replay.CasePath(filepath.Join("..", "..", "testdata"), "app-send-audio"))
	if err != nil {
		t.Fatal(err)
	}
	for name, report := range map[string]string{
		"no report":              "",
		"a lost line":            `{"recorder failures": 1}`,
		"a report with no count": `{"emoji WAWebProtobufsE2E.ReactionMessage.text": 2}`,
		"a clean report":         `{"recorder failures": 0}`,
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, "recording.jsonl")
			if err := os.WriteFile(path, recording, 0o600); err != nil {
				t.Fatal(err)
			}
			if report != "" {
				if err := os.WriteFile(filepath.Join(dir, "recording.report.json"), []byte(report), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			err := run(path, "", true, replay.Approver)
			clean := name == "a clean report"
			if clean != (err == nil) || clean != (replay.CheckReviewed(path) == nil) {
				t.Errorf("approve = %v; want a stamp only beside a clean report", err)
			}
		})
	}
}
