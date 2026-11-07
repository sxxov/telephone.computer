package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"telephone.computer/core/replay"
	"telephone.computer/core/replay/replaytest"
)

// clean is the report of a recording whose recorder lost nothing.
var clean = map[string]int{replay.FailuresKey: 0}

// -approve stamps through replay.Approve, so it refuses what Approve refuses (replay's tests have every case): here, a
// recording whose recorder lost an observation.
func TestApproveRefusesWhatReplayApproveRefuses(t *testing.T) {
	t.Parallel()
	recording := replaytest.Case(t, "whatsapp", "app-send-audio")
	path := replaytest.Stage(t, recording, map[string]int{replay.FailuresKey: 1}, replay.ReportPath)
	if run(&bytes.Buffer{}, []string{path}, "", true, replay.Approver) == nil || replay.CheckReviewed(path) == nil {
		t.Error("-approve stamped a recording whose recorder lost an observation")
	}
}

// A folder stands for every recording under it waiting for a stamp, a stale one included, and only those: each is
// summarised, and -approve stamps exactly the recordings summarised.
func TestAFolderReviewsAndStampsEveryRecordingWaitingInIt(t *testing.T) {
	t.Parallel()
	recording := replaytest.Case(t, "whatsapp", "app-send-audio")
	stamped := replaytest.Stage(t, recording, clean, replay.ReportPath)
	stale := replaytest.Stage(t, recording, clean, replay.ReportPath)
	unstamped := replaytest.Stage(t, recording, clean, replay.ReportPath)
	err := errors.Join(replay.Approve(stamped, replay.Approver, time.Now()), replay.Approve(stale, replay.Approver,
		time.Now()), os.WriteFile(stale, replaytest.Case(t, "whatsapp", "app-sends"), 0o600))
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	folders := []string{filepath.Dir(stamped), filepath.Dir(stale), filepath.Dir(unstamped)}
	err = run(&out, folders, "", true, replay.Approver)
	summary := out.String()
	if err != nil || strings.Contains(summary, "== "+stamped) {
		t.Fatalf("a folder holding a stamped recording reviewed it again, or failed: %v\n%s", err, summary)
	}
	for _, path := range []string{stale, unstamped} {
		if !strings.Contains(summary, "== "+path+"\n") || replay.CheckReviewed(path) != nil {
			t.Errorf("%s waited for a stamp and was not summarised and stamped:\n%s", path, summary)
		}
	}
}

// A replay's golden waiting in a folder is printed whole, since nothing decodes it to summarise, and only the Approver
// stamps it, for its exact bytes.
func TestAGoldenIsPrintedWholeAndStampedOnlyByTheApprover(t *testing.T) {
	t.Parallel()
	folder := t.TempDir()
	path := filepath.Join(folder, "phone-sends.golden")
	if err := os.WriteFile(path, []byte("line 1 *events.Connected\nline 2 *events.Message text=5\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if run(&bytes.Buffer{}, []string{folder}, "", true, "mautrix-engineer") == nil || replay.CheckReviewed(path) == nil {
		t.Fatal("the author stamped a golden")
	}
	var out bytes.Buffer
	if err := run(&out, []string{folder}, "", true, replay.Approver); err != nil {
		t.Fatal(err)
	}
	if want := "== " + path + "\nline 1 *events.Connected\nline 2 *events.Message text=5\n"; !strings.HasPrefix(out.String(), want) {
		t.Errorf("the review printed %q, not the golden whole", out.String())
	}
	if err := replay.CheckReviewed(path); err != nil {
		t.Error(err)
	}
}

// A folder where nothing waits is an error, so a mistyped folder never reads as a clean review.
func TestAFolderWhereNothingWaitsIsAnError(t *testing.T) {
	t.Parallel()
	if err := run(&bytes.Buffer{}, []string{t.TempDir()}, "", false, ""); err == nil {
		t.Error("an empty folder passed review")
	}
}
