package main

import (
	"os"
	"path/filepath"
	"testing"

	"telephone.computer/connector-runtime/replay"
)

// -approve stamps through replay.Approve, so it refuses what Approve refuses
// (replay's tests have every case): here, a recording whose recorder lost an
// observation.
func TestApproveRefusesWhatReplayApproveRefuses(t *testing.T) {
	recording, _, err := replay.ReadCase(replay.CasePath(filepath.Join("..", "..", "testdata"), "app-send-audio"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "recording.jsonl")
	if err := os.WriteFile(path, recording, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(replay.ReportPath(path), []byte(`{"recorder failures": 1}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if run(path, "", true, replay.Approver) == nil || replay.CheckReviewed(path) == nil {
		t.Error("-approve stamped a recording whose recorder lost an observation")
	}
}
