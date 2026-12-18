package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"telephone.computer/core/harness/recordings"
	"telephone.computer/core/replay"
	"telephone.computer/shared/harness/templates"
)

// clean is the report of a recording whose recorder lost nothing.
var clean = map[string]int{replay.ReportFailuresKey: 0}

// -approve stamps through replay.ApproveReview, so it refuses what Approve refuses (replay's tests have every case): here, a
// recording whose recorder lost an observation.
func TestApproveRefusesWhatReplayApproveRefuses(t *testing.T) {
	t.Parallel()
	recording := recordings.ReadCase(t, "whatsapp", "app-send-audio")
	path := recordings.Stage(t, recording, map[string]int{replay.ReportFailuresKey: 1})
	if run(&bytes.Buffer{}, []string{path}, "", true, replay.ReviewApprover) == nil || replay.CheckReview(path) == nil {
		t.Error("-approve stamped a recording whose recorder lost an observation")
	}
}

// A folder stands for every recording under it waiting for a stamp, a stale one included, and only those: each is
// summarised, and -approve stamps exactly the recordings summarised.
func TestAFolderReviewsAndStampsEveryRecordingWaitingInIt(t *testing.T) {
	t.Parallel()
	recording := recordings.ReadCase(t, "whatsapp", "app-send-audio")
	stamped := recordings.Stage(t, recording, clean)
	stale := recordings.Stage(t, recording, clean)
	unstamped := recordings.Stage(t, recording, clean)
	err := errors.Join(replay.ApproveReview(stamped, replay.ReviewApprover), replay.ApproveReview(stale, replay.ReviewApprover), os.WriteFile(stale, recordings.ReadCase(t, "whatsapp", "app-sends"), 0o600))
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	folders := []string{filepath.Dir(stamped), filepath.Dir(stale), filepath.Dir(unstamped)}
	err = run(&out, folders, "", true, replay.ReviewApprover)
	summary := out.String()
	if err != nil || strings.Contains(summary, "== "+stamped) {
		t.Fatalf("a folder holding a stamped recording reviewed it again, or failed: %v\n%s", err, summary)
	}
	for _, path := range []string{stale, unstamped} {
		if !strings.Contains(summary, "== "+path+"\n") || replay.CheckReview(path) != nil {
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
	if run(&bytes.Buffer{}, []string{folder}, "", true, "mautrix-engineer") == nil || replay.CheckReview(path) == nil {
		t.Fatal("the author stamped a golden")
	}
	var out bytes.Buffer
	if err := run(&out, []string{folder}, "", true, replay.ReviewApprover); err != nil {
		t.Fatal(err)
	}
	if want := "== " + path + "\nline 1 *events.Connected\nline 2 *events.Message text=5\n"; !strings.HasPrefix(out.String(), want) {
		t.Errorf("the review printed %q, not the golden whole", out.String())
	}
	if err := replay.CheckReview(path); err != nil {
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

// A database waiting in a folder, whatever its name, is shown as replay.ReviewDatabase reads it, every row, and stamped
// through the approval a golden takes, for its exact bytes. A file there that is neither text nor a database is shown
// by nothing, so the run stops at it and stamps it not.
func TestADatabaseInAFolderIsShownRowByRowAndStamped(t *testing.T) {
	t.Parallel()
	folder := t.TempDir()
	path := filepath.Join(folder, "data", "networks", "whatsapp.db")
	templates.WriteDatabase(t, path, "CREATE TABLE portal (name TEXT)", "INSERT INTO portal VALUES ('lorem ipsum')")
	var out bytes.Buffer
	if err := run(&out, []string{folder}, "", true, replay.ReviewApprover); err != nil {
		t.Fatal(err)
	}
	if want := "== " + path + "\ndatabase digest "; !strings.HasPrefix(out.String(), want) ||
		!strings.Contains(out.String(), "\n  name=\"lorem ipsum\"\n") || replay.CheckReview(path) != nil {
		t.Errorf("the database was not shown row by row and stamped:\n%s", out.String())
	}
	opaque := filepath.Join(folder, "data", "blob.bin")
	if err := os.WriteFile(opaque, []byte{0xfe, 0xff}, 0o600); err != nil {
		t.Fatal(err)
	}
	if run(&bytes.Buffer{}, []string{folder}, "", true, replay.ReviewApprover) == nil || replay.CheckReview(opaque) == nil {
		t.Error("bytes nothing shows were stamped")
	}
}
