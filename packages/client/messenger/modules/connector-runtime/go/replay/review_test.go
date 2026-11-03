package replay

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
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

// rewrite changes typed values in a recording, line by line, and writes each
// line back as the recorder would: a leak a scrubber bug could leave.
func rewrite(t *testing.T, recording []byte, change func(value any)) []byte {
	t.Helper()
	entries, err := ReadRecording(bytes.NewReader(recording))
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	for _, entry := range entries {
		line := entry.Line
		if entry.Decoded != nil {
			change(entry.Decoded)
			if line.Value, err = encode(reflect.ValueOf(entry.Decoded)); err != nil {
				t.Fatal(err)
			}
		}
		raw, err := marshalLine(line)
		if err != nil {
			t.Fatal(err)
		}
		out.Write(raw)
	}
	return out.Bytes()
}

// The review finds nothing in a clean session, and lists what a person must
// still judge: values kept verbatim, mapped JIDs, masked names.
func TestTheReviewOfACleanSessionHasNoAnomaly(t *testing.T) {
	t.Parallel()
	clean, err := ReviewRecording(recordSession(t, testKey), nil)
	if err != nil {
		t.Fatal(err)
	}
	if clean.Lines != len(fakeSession(t)) || len(clean.Withheld) != 0 || len(clean.Anomalies) != 0 ||
		clean.Tokens["WAWebProtobufsE2E.ImageMessage.mimetype image/jpeg"] != 1 || len(clean.JIDs) == 0 ||
		len(clean.Names) == 0 || clean.Text == 0 || clean.Times == 0 {
		t.Fatalf("summary of the clean session:\n%s", clean)
	}
}

// Each value a scrub cannot have written is an anomaly, listed in full: a
// sentence in a text field, symbols that spell in a name, a real time as a
// time or as a number, a JID user outside the grammar, an emoji field
// holding letters, a line not in the recorder's encoding. A real name in a
// name field is not an anomaly (a mask draws letters too), so it is listed
// for a person to judge. Approve refuses the recording.
func TestTheReviewFlagsEveryValueNoScrubWrites(t *testing.T) {
	t.Parallel()
	recording := recordSession(t, testKey)
	real := time.Date(2026, 11, 3, 9, 30, 10, 0, time.UTC)
	leaked := rewrite(t, recording, func(value any) {
		message, ok := value.(*events.Message)
		if !ok {
			return
		}
		switch {
		case message.Message.GetReactionMessage() != nil:
			message.Message.ReactionMessage.Text = proto.String("ⒿⓄⒽⓃ")
		case message.Message.GetExtendedTextMessage() != nil:
			message.Message.ExtendedTextMessage.Text = proto.String("Hello Alice, see you at 8")
			message.Info.PushName = "Alice Tan"
			message.Info.Timestamp = real
			message.RetryCount = int(real.Unix())
		case message.Message.GetImageMessage() != nil:
			message.Info.PushName = "ⓐⓛⓘⓒⓔ"
			message.Info.Sender = types.JID{User: "Alice Tan", Server: types.DefaultUserServer}
		}
	})
	leaked = bytes.Replace(leaked, []byte(`{"v":1,"seq":0,`), []byte(`{"v":1, "seq":0,`), 1)
	review, err := ReviewRecording(leaked, recording)
	if err != nil {
		t.Fatal(err)
	}
	summary := review.String()
	for _, want := range []string{
		`"Hello Alice, see you at 8"`, `"ⓐⓛⓘⓒⓔ"`, `"2026-11-03T09:30:10Z"`, `RetryCount: a number that reads as a real time: "1793698210"`,
		`"Alice Tan@s.whatsapp.net"`, `ReactionMessage.text: more or other than one emoji`, "line 1: holds more than its type",
		"  1  Alice Tan\n", "lines added",
	} {
		if !strings.Contains(summary, want) {
			t.Errorf("summary misses %s:\n%s", want, summary)
		}
	}
	if len(review.Anomalies) != 7 {
		t.Errorf("%d anomalies, want 7:\n%s", len(review.Anomalies), strings.Join(review.Anomalies, "\n"))
	}
	path := filepath.Join(t.TempDir(), "leaked.jsonl")
	if err := os.WriteFile(path, leaked, 0o600); err != nil {
		t.Fatal(err)
	}
	if Approve(path, "mautrix-engineer", time.Now()) == nil {
		t.Fatal("a recording with anomalies was approved")
	}
}

// A verbatim value in a field the reviewed list does not name is an anomaly,
// and so is a number of a time's size in a field not on the size list.
func TestAKeptValueOutsideTheReviewedListsIsAnAnomaly(t *testing.T) {
	t.Parallel()
	checks := newAudit()
	checks.kept, checks.sizes = map[string]bool{}, map[string]bool{}
	image := &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), FileLength: proto.Uint64(1_500_000_000)}
	walker{leaf: checks}.value(image)
	if len(checks.anomalies) != 2 {
		t.Fatalf("anomalies: %q", checks.anomalies)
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
	if err := Approve(path, Approver, time.Now()); err != nil {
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

// Only the security engineer approves a recording, on a date: a stamp for the
// right bytes by anyone else (its author among them), or with no date, does
// not pass, and Approve writes no such stamp.
func TestOnlyTheSecurityEngineersDatedStampPasses(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "recording.jsonl")
	recording := recordSession(t, testKey)
	if err := os.WriteFile(path, recording, 0o600); err != nil {
		t.Fatal(err)
	}
	if Approve(path, "mautrix-engineer", time.Now()) == nil {
		t.Error("the author approved their own recording")
	}
	sum := sha256.Sum256(recording)
	for _, stamp := range []Stamp{
		{Reviewer: "mautrix-engineer (author; security-engineer review pending)", Reviewed: "2026-11-03"},
		{Reviewer: "security-engineer, mautrix-engineer", Reviewed: "2026-11-03"},
		{Reviewer: Approver, Reviewed: "today"},
		{Reviewer: Approver},
	} {
		stamp.SHA256 = hex.EncodeToString(sum[:])
		encoded, err := json.Marshal(stamp)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path+".review", encoded, 0o600); err != nil {
			t.Fatal(err)
		}
		if CheckReviewed(path) == nil {
			t.Errorf("a stamp by %q on %q passed", stamp.Reviewer, stamp.Reviewed)
		}
	}
}
