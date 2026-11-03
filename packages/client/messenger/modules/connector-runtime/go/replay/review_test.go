package replay

import (
	"bytes"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Nothing recorded is committed unreviewed: every recording under testdata
// carries a stamp for its exact bytes, so a recording changed after its
// review, or never reviewed, fails here.
func TestEveryCommittedRecordingIsReviewed(t *testing.T) {
	t.Parallel()
	var recordings int
	err := filepath.WalkDir("testdata", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || filepath.Ext(path) != ".jsonl" {
			return err
		}
		recordings++
		if err := CheckReviewed(path); err != nil {
			t.Error(err)
		}
		return nil
	})
	if err != nil || recordings == 0 {
		t.Fatalf("walk testdata: %v, %d recordings", err, recordings)
	}
}

// The summary sorts what the scrubber made from what a person must judge,
// and looks inside the inline history: a name or sentence that escaped the
// scrub is listed in full, and a real date is called out.
func TestTheReviewListsWhatAPersonMustJudge(t *testing.T) {
	t.Parallel()
	recording := recordSession(t, testKey)
	clean, err := ReviewRecording(recording, nil)
	if err != nil {
		t.Fatal(err)
	}
	if clean.Lines != len(fakeSession(t)) || len(clean.Withheld) != 0 || len(clean.OffEpoch) != 0 ||
		clean.Tokens["image/jpeg"] != 1 || clean.Tokens["peer"] == 0 || clean.JIDs == 0 || clean.Filler == 0 {
		t.Fatalf("summary of the clean session:\n%s", clean)
	}
	if clean.Others["Vmsjr Rqj"] == 0 {
		t.Errorf("the masked push name is not listed for a person to judge:\n%s", clean)
	}
	leaked := bytes.Replace(recording, []byte(`"Vmsjr Rqj"`), []byte(`"Alice Tan"`), 1)
	leaked = bytes.Replace(leaked, []byte(`"2100-01-01T00:00:11Z"`), []byte(`"2026-11-03T09:30:10Z"`), 1)
	leaked = bytes.Replace(leaked, []byte(`"messageTimestamp":"4102272001"`), []byte(`"messageTimestamp":"1793521800"`), 1)
	review, err := ReviewRecording(leaked, recording)
	if err != nil {
		t.Fatal(err)
	}
	summary := review.String()
	for _, want := range []string{"Alice Tan", "2026-11-03T09:30:10Z", "messageTimestamp 1793521800", "2 lines added, 2 removed"} {
		if !strings.Contains(summary, want) {
			t.Errorf("summary misses %q:\n%s", want, summary)
		}
	}
	for _, planted := range []string{`"Vmsjr Rqj"`, `"2100-01-01T00:00:11Z"`, `"messageTimestamp":"4102272001"`} {
		if !bytes.Contains(recording, []byte(planted)) {
			t.Fatalf("the session no longer scrubs to %s, which this test plants over", planted)
		}
	}
}

func TestAStampCoversExactlyTheReviewedBytes(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "recording.jsonl")
	if err := os.WriteFile(path, recordSession(t, testKey), 0o600); err != nil {
		t.Fatal(err)
	}
	if CheckReviewed(path) == nil {
		t.Fatal("an unstamped recording passed")
	}
	if Approve(path, "", time.Now()) == nil {
		t.Fatal("a stamp without a reviewer was written")
	}
	if err := Approve(path, "mautrix-engineer", time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := CheckReviewed(path); err != nil {
		t.Fatal(err)
	}
	file, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.WriteString("{}\n"); err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	if CheckReviewed(path) == nil {
		t.Fatal("a recording changed after its review passed")
	}
}
